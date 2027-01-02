#!/usr/bin/env python3
"""Holds three or four snapshots of one gbrain brain against each other, row by row: before `gbrain engine move`, after it, and after `gbrain engine back`.

    python3 -I parity_check.py EVIDENCE_FOLDER [--out REPORT.json] [--stages FILE] [--show-text]

It reads files (INTERFACE.md), opens no brain, no network and no program, and asks no model. It prints one JSON report.
Exit code: 0 pass, 1 fail, 3 nobody can say (unknown or blocked), 2 usage.

A check ends as
  pass      every row and field it names was compared and is the same, or differs only in a way that gbrain's public code makes on purpose (counted in `explained`)
  fail      a row is missing, extra or different
  unknown   there is a difference or a gap that this evidence can't decide
  empty     the evidence has no such rows, so nothing was shown
  blocked   the evidence itself can't be used
Without --show-text no text or name from the brain is in the report: only row numbers, columns, dates and keyed prints.
"""
import argparse, collections, datetime, hashlib, hmac, json, os, re, sqlite3, struct, sys, tempfile
from decimal import Decimal
from pathlib import Path

FORMAT, REPORT = 'gbrain-parity/1', 'gbrain-parity-report/1'
STATES = {'before': 'old', 'moved': 'engine', 'before_return': 'engine', 'returned': 'old'}
NEEDED = ('before', 'moved', 'returned')

# What gbrain's public code says of each table: src/core/brain-copy/tables.ts and read-postgres.ts at this revision. A table that isn't here is `unknown`.
RULES_FROM = '0a8d23947e4e'
KEPT_WITH_PAGE = 'tags raw_data wanted_links link_transitions link_relationships synthesis_evidence entity_identities page_label_guards core_edit_notices page_aliases slug_aliases slug_rename_history'.split()
KEPT_WITH_ROW = 'derivation_inputs needs_rederive owner_only_marks'.split()
KEPT_WITH_SOURCE = 'access_groups access_group_members access_member_sources page_purges fact_withdrawals fact_purges access_rules'.split()
COMPARED = 'pages content_chunks page_versions links timeline_entries takes facts sources access_members page_body_manifest page_segment_texts'.split()
LEFT_OUT = {kind: tables.split() for kind, tables in {
    'connections': 'access_tokens access_member_links oauth_clients oauth_codes oauth_tokens oauth_refresh_rotations oauth_grant_audit', 'secrets': 'secret_store secret_store_occurrence',
    'attachments': 'files libraries library_grants', 'tasks': 'tasks task_corrections open_loops loop_suppressions action_intents',
    'beliefs': 'belief_events belief_redactions belief_page_lifetimes belief_commit_marks belief_retier_manifest drift_decisions learning_items',
    'skills': 'shared_skill_heads shared_skill_members shared_skill_packs shared_skill_policies shared_skill_policy_audit shared_skill_revisions', 'guests': 'guest_sources guest_marks guest_promotions',
    'proposals': 'decide_proposals decide_review_proposals decide_calibrations decision_receipts write_gate_holds write_gate_hold_rechecks write_gate_receipts memory_proposals link_edge_proposals take_proposals trust_proposals',
    'questions': 'pinned_questions question_evidence', 'people': 'entity_identity_reviews people_promotion_receipts',
    'calibration': 'calibration_profiles take_domain_assignments take_grade_cache take_horizons retrieval_feedback retrieval_weights', 'wakes': 'wake_crons wake_subscriptions wake_terms_acceptances wake_forgets',
    'trust-rules': 'trust_allow_rules', 'kept-pages': 'kept_pages kept_page_rows', 'purged-takes': 'take_purges reason_purge_tombstones', 'episodes': 'episode_enrollments episode_evidence episode_replay_seals'}.items()}
NOT_NEEDED = set('''access_policy_migrations access_policy_revisions access_policy_state access_read_log budget_ledger budget_reservations chat_usage_log chronicle_judge_reservations chronicle_page_state chunk_fts code_edges_chunk
 code_edges_symbol code_traversal_cache config context_volunteer_events conversation_parser_llm_cache conversation_publication_clock decide_review_queue decide_spend decide_state decide_sweep_deferred derived_generation_activations
 derived_generation_attempts derived_generation_items derived_generation_valve derived_generations dream_synthesis_completions dream_verdicts engine_shadow_capture_gaps engine_shadow_capture_state engine_shadow_row_images
 engine_writer_coverage_gaps engine_writer_observations engine_writer_sessions episode_source_cleanup_claims eval_candidates eval_capture_failures eval_contradictions_cache eval_contradictions_runs eval_takes_quality_runs
 extract_atoms_page_state extract_atoms_transcript_state extract_rollup_7d fact_relink_attempts file_migration_ledger gbrain_cycle_locks git_canonical_brain ingest_applied_captures ingest_log library_session_taint mcp_request_log
 mcp_request_log_rollup mcp_spend_log mcp_spend_reservations mention_gazetteer_entries mention_index_status migration_impact_log minion_attachments minion_budget_log minion_inbox minion_jobs minion_lease_pressure_log minion_self_fix_log
 model_batch_attempts model_batch_items model_batch_source_grants model_batches op_checkpoint_paths op_checkpoints page_body_staging_parts page_body_staging_texts page_body_stagings page_derivation_spend page_embedding_budget
 page_extraction_state page_facts_reconcile page_generation_clock page_mention_state page_projection_jobs page_retrievals page_segment_derivation_purge_pages page_segment_derivation_purges page_segment_derivations page_view_digests
 page_write_guards people_candidate_labels persistence_brain persistence_consumers persistence_counters persistence_effects persistence_graduation persistence_host_bindings persistence_local_writers persistence_requests
 persistence_source_bindings persistence_topology_changes persistence_worktree_refreshes persistence_worktrees persistence_writer_protocols planner_stats_deltas planner_stats_state query_cache retrieval_event_links retrieval_event_pages
 retrieval_events search_telemetry session_context_state shared_skill_delivery_batches shared_skill_revision_leases shared_skill_state source_ingestion_receipts subagent_messages subagent_rate_leases subagent_tool_executions
 sync_notifier_leases sync_notifier_sources sync_wanted_markers take_nudge_log think_ab_results trust_policy_state wake_cron_runs'''.split())
OUR_PACK = 'gbrain-memory'   # DEFAULT_SHARED_PACK_ID, src/core/shared-skills/setup-bundle.ts
# Columns that the copy of the original row leaves out, because their text or numbers are in a field of their own.
NOT_IN_ORIGINAL = {'pages': {'compiled_truth', 'timeline', 'search_vector'}, 'page_versions': {'compiled_truth', 'timeline'}, 'content_chunks': {'chunk_text', 'search_vector', 'embedding', 'embedding_image', 'embedding_multimodal'}, 'facts': {'embedding'}, 'takes': {'embedding'}}
NOT_COVERED = ['embeddings: the engine\'s vector index is not in the snapshots', 'files in the Git repositories on either side', 'what commands and MCP tools answer; this holds what is stored',
    'who may read what, beyond private marks that got wider or narrower', 'a kill, a full disk or a power cut on the way', 'whether two live facts contradict each other: only that both sides have the same live ones']
CHILD_OF = {'page_versions': 'page_id', 'links': 'from_page_id', 'timeline_entries': 'page_id', 'takes': 'page_id', 'content_chunks': 'page_id', 'tags': 'page_id'}
OWNED = {**CHILD_OF, 'page_body_manifest': 'page_id'}

loads = lambda text: json.loads(text, parse_float=Decimal)
class Blocked(Exception): pass


class State:
    """The rows of one snapshot, on disk, so a big brain fits."""
    def __init__(self, db, name): self.db, self.name, self.header, self.tables, self.unordered = db, name, {}, collections.Counter(), 0
    def load(self, path, want_sha):
        sha, rows, ended, at = hashlib.sha256(), 0, None, 0
        def lines():
            nonlocal rows, ended, at
            with open(path, 'rb') as f:
                for raw in f:
                    at += 1; sha.update(raw)
                    if ended is not None: raise Blocked(f'{self.name}: there is something after the end mark')
                    try: line = loads(raw)
                    except ValueError: raise Blocked(f'{self.name}: line {at} is no JSON')
                    if at == 1:
                        self.header = line.get('header') or {}
                        if self.header.get('format') != FORMAT or self.header.get('state') != self.name or self.header.get('side') != STATES[self.name]: raise Blocked(f'{self.name}: the header is of another format, state or side')
                    elif 'end' in line: ended = line['end'].get('rows')
                    elif 'table' in line:
                        row, kind = line['row'], line['table']; rows += 1; self.tables[kind] += 1
                        key = str(row['id']) if 'id' in row else f"{row['source_id']}/{row['sha256']}" if kind == 'page_segment_texts' else hashlib.sha256(canon(row).encode()).hexdigest() + f'/{rows}'
                        yield self.name, kind, key, as_int(row.get(OWNED.get(kind, ''))), json.dumps(row, default=str_number)
                    elif 'kind' in line:
                        rows += 1; self.tables[line['kind']] += 1; alone = line['kind'] in ('page', 'body', 'fact')
                        yield self.name, line['kind'], str(line['owner']) if alone else f"{line['owner']}/{line['id']}", line['owner'], json.dumps(line['row'], default=str_number)
                    else: raise Blocked(f'{self.name}: line {at} is neither a row nor an end mark')
        try: self.db.executemany('INSERT INTO rows VALUES (?,?,?,?,?)', lines())
        except sqlite3.IntegrityError: raise Blocked(f'{self.name}: the same row is there twice (line {at})')
        if ended is None: raise Blocked(f'{self.name}: no end mark, so the file was cut short')
        if ended != rows: raise Blocked(f'{self.name}: {rows} rows, and the end mark says {ended}')
        for table, n in (self.header.get('tables') or {}).items():
            if self.tables[table] != n: raise Blocked(f'{self.name}: {self.tables[table]} rows of {table}, and the header says {n}')
        if want_sha is not None and sha.hexdigest() != want_sha: raise Blocked(f'{self.name}: the file is not the one in manifest.json')
        return sha.hexdigest()
    def get(self, kind, key):
        if getattr(self, 'last', None) != (kind, str(key)):   # the rows of one page come together, and each asks for its page
            row = self.db.execute('SELECT data FROM rows WHERE state=? AND kind=? AND key=?', (self.name, kind, str(key))).fetchone(); self.last, self.row = (kind, str(key)), row and row[0]
        return self.row and loads(self.row)
    def each(self, kind):
        for key, owner, data in self.db.execute('SELECT key, owner, data FROM rows WHERE state=? AND kind=? ORDER BY owner, rowid', (self.name, kind)): yield key, owner, loads(data)
    def of(self, kind, owner): return [(key, loads(data)) for key, data in self.db.execute('SELECT key, data FROM rows WHERE state=? AND kind=? AND owner=? ORDER BY rowid', (self.name, kind, owner))]
    def raw_of(self, kind, owner): return self.db.execute('SELECT key, data FROM rows WHERE state=? AND kind=? AND owner=? ORDER BY key', (self.name, kind, owner)).fetchall()
    def count(self, kind): return self.tables[kind]


def str_number(v):
    if isinstance(v, Decimal): return float(v)
    raise TypeError(type(v))
def as_int(v): return v if isinstance(v, int) else None
def canon(v): return json.dumps(plain(v), sort_keys=True, ensure_ascii=False)
def plain(v):
    if isinstance(v, dict): return {k: plain(x) for k, x in v.items()}
    if isinstance(v, list): return [plain(x) for x in v]
    if isinstance(v, (Decimal, float)): return int(v) if v == int(v) else str(Decimal(str(v)).normalize())
    if isinstance(v, int) and not isinstance(v, bool) and abs(v) > 2**53 - 1: return str(v)   # the engine keeps such a number as text
    return v
def single(v): return struct.unpack('f', struct.pack('f', float(v or 0)))[0]

DAY = re.compile(r'\d{4}-\d\d-\d\d$')
def moment(v):
    """A date or time as a moment in milliseconds, as gbrain's copy writes it. None if there is none."""
    if v in (None, ''): return None
    text = str(v); t = datetime.datetime.fromisoformat(text + 'T00:00:00+00:00' if DAY.match(text) else text.replace(' ', 'T').replace('Z', '+00:00'))
    t = t if t.tzinfo else t.replace(tzinfo=datetime.timezone.utc); return t.astimezone(datetime.timezone.utc).replace(microsecond=t.microsecond // 1000 * 1000)
ZONED = re.compile(r'\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|z|[+-]\d\d:?\d\d)$')
def same_moment(a, b):
    """Whether b is the moment a, which names its time zone, as the old engine writes one: in UTC, with milliseconds."""
    try: return bool(isinstance(a, str) and isinstance(b, str) and a != b and ZONED.match(a) and re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z', b) and moment(a) == moment(b))
    except ValueError: return False
def date_change(a, b):
    a, b = moment(a), moment(b)
    if a == b: return None
    if a is None: return 'appeared'
    if b is None: return 'lost'
    if b == a.replace(hour=0, minute=0, second=0, microsecond=0): return 'cut_to_the_day'
    return 'other_day' if a.date() != b.date() else 'other_time_same_day'

CITED = re.compile(r'\[Source:([^\]]*)\]')
def in_a_source(page, day, source, summary):
    """Whether a paragraph of the page has this dated source, and besides its sources says just this sentence: that's how the old engine reads such an entry."""
    bare = lambda text: re.sub(r'[*_`\s]+', ' ', CITED.sub(' ', text)).strip()
    return any(bare(part) == bare(summary) and any(re.search(rf'(?:^|;)\s*{re.escape(source)}\s*,\s*{re.escape(day)}\s*(?:;|$)', named) for named in CITED.findall(part)) for part in re.split(r'\n\s*\n', f"{page.get('compiled_truth') or ''}\n\n{page.get('timeline') or ''}"))
def two_lines(page, day, source, summary):
    """Whether the timeline of a page has exactly two lines with this day, source and sentence, and they differ in white space alone."""
    one = lambda text: re.sub(r'\s+', ' ', text).strip(); lines = [line for line in (page.get('timeline') or '').split('\n') if day in line and source in line and one(line).endswith(one(summary))]
    return len(lines) == 2 and lines[0] != lines[1] and one(lines[0]) == one(lines[1])
FENCE = re.compile(r'<!-+ gbrain:facts:begin -+>.*?<!-+ gbrain:facts:end -+>', re.S)
def cells(line): return [c.strip() for c in re.split(r'(?<!\\)\|', line.strip())[1:-1]] if line.strip().startswith('|') else None
def fence_rows(text):
    """The rows of the facts tables in a page's text: number, claim, whether it's struck, and the other cells."""
    rows = []
    for table in FENCE.findall(text or ''):
        for line in table.split('\n'):
            c = cells(line)
            if c and c[0].isdigit() and len(c) >= 10: rows.append({'n': int(c[0]), 'claim': c[1].removeprefix('~~').removesuffix('~~') if c[1].startswith('~~') else c[1], 'struck': c[1].startswith('~~'), 'rest': c[2:4] + c[5:7] + [c[8]], 'visibility': c[4]})
    return rows
def meaning(text, ended):
    """gbrain strikes the row of a forgotten fact when somebody reads the page, and the old brain may still store it unstruck. So a row that is struck, or whose fact has ended, is the same row either way."""
    lines, marks = [], {}
    def table(m):
        out = []
        for line in m.group(0).split('\n'):
            c = cells(line)
            if not (c and c[0].isdigit() and len(c) >= 10): out.append(line); continue
            struck = c[1].startswith('~~'); over = struck or int(c[0]) in ended; claim = c[1].removeprefix('~~').removesuffix('~~') if struck else c[1]; marks[int(c[0])] = c[4]
            out.append(json.dumps([c[0], claim, over, c[2], c[3], c[5], c[6], c[8]] + ([] if over else [c[4], c[7], c[9]]), ensure_ascii=False))
        return '\n'.join(out)
    return FENCE.sub(table, text or '').strip(), marks


class Tally:
    """One check while it runs."""
    def __init__(self, report, scope, name, what): self.r, self.scope, self.name, self.what = report, scope, name, what; self.compared = 0; self.wrong, self.open, self.explained = collections.Counter(), collections.Counter(), collections.Counter(); self.examples = []; self.numbers = {}
    def same(self, n=1): self.compared += n
    def note(self, row, field, want, got, how, to):
        to[how] += 1
        # Each row is named: whoever holds two releases against each other can't see a new one that isn't, and which ones were named was chance. Only the dates of the return, one for each page that was saved on the engine, are five.
        if how != 'time_of_the_return' or sum(1 for e in self.examples if (e['how'], e['field']) == (how, field)) < 5: self.examples.append({'row': row, 'field': field, 'expected': self.r.show(want), 'observed': self.r.show(got), 'how': how})
    def fail(self, row, field, want, got, how='different'): self.note(row, field, want, got, how, self.wrong if not self.r.doubt.get(self.scope) else self.open)
    def unknown(self, row, field, want, got, how): self.note(row, field, want, got, how, self.open)
    def equal(self, row, field, want, got, how='different'):
        self.compared += 1
        if want != got: self.fail(row, field, want, got, how)
        return want == got
    def date(self, row, field, want, got, back_from=None):
        self.compared += 1; how = date_change(want, got)
        # `back_from`: when the last save on the engine was made. A date after that can only come from the way back.
        if how in ('other_day', 'other_time_same_day') and back_from and moment(want) <= back_from < moment(got): how = 'time_of_the_return'
        if how: self.fail(row, field, want, got, how)
        return how is None
    def done(self, passed='', failed=''):
        status = 'fail' if self.wrong else 'unknown' if self.open else 'pass' if self.compared else 'empty'
        reason = failed if status == 'fail' else passed if status == 'pass' else 'The evidence has no such rows, so this shows nothing.' if status == 'empty' else self.r.doubt.get(self.scope) or 'There is a difference, and this evidence can\'t say whether something is lost: ' + ', '.join(sorted(self.open)) + '.'
        self.r.add(self.scope, self.name, status, {'what': self.what, **{k: v[0] for k, v in self.numbers.items()}}, {'compared': self.compared, **{k: v[1] for k, v in self.numbers.items()}, 'different': dict(self.wrong), 'undecided': dict(self.open), 'explained': dict(self.explained)}, reason, self.examples)


class Report:
    def __init__(self, show_text): self.show_text, self.checks, self.omissions, self.doubt, self.key, self.revision = show_text, [], [], {}, b'', None
    def called(self, name, there, here=None):
        """A page or a fact in a list of what is wrong, by its name and its row. With the row alone another fact said before it would change which one is meant, and two releases are held against each other by these names. Without leave to show texts it is the row."""
        return f"{name} ({f'{here}, ' if here else ''}{there})" if self.show_text else f'{here} ({there})' if here else there
    def show(self, v):
        if isinstance(v, (list, tuple, set)): return [self.show(x) for x in (sorted(v, key=str) if isinstance(v, set) else v)][:20]
        if v is None or isinstance(v, (bool, int, Decimal, float)): return float(v) if isinstance(v, Decimal) else v
        text = v if isinstance(v, str) else canon(v)
        if not text or re.match(r'\d{4}-\d\d-\d\d([T ][\d:.,Z+-]*)?$', text) or text in WORDS: return text
        return text[:200] if self.show_text else f'print:{hmac.new(self.key, text.encode(), "sha256").hexdigest()[:12]}'
    def tally(self, scope, name, what): return Tally(self, scope, name, what)
    def add(self, scope, name, status, expected, observed, reason, examples=()): self.checks.append({'scope': scope, 'evidence_revision': self.revision, 'check': name, 'status': status, 'expected': expected, 'observed': observed, 'reason': reason, **({'examples': list(examples)} if examples else {})})
    def omit(self, scope, what, rows, why): self.omissions.append({'scope': scope, 'what': what, 'rows': rows, 'why': why})
WORDS = {'missing', 'extra', 'there', 'live', 'ended', 'deleted', 'private', 'world', 'open', 'struck', 'gone'}


# ---- what the old brain says, in the words of the engine: read-postgres.ts

def text_of(state, row, page, version=False):
    if row.get('body_storage') != 'segmented': return row.get('compiled_truth') or '', row.get('timeline') or ''
    at, out = row.get('body_generation') or 0, {'truth': b'', 'timeline': b''}
    for m in sorted((m for _, m in state.of('page_body_manifest', page) if m.get('staging_id') is None and m['gen_from'] <= at and (m.get('gen_to') is None or m['gen_to'] > at)), key=lambda m: m['seq']):
        piece = state.get('page_segment_texts', f"{m['source_id']}/{m['sha256']}"); out[m['region']] += bytes.fromhex(piece['body'][2:]) if piece else b''
    return out['truth'].decode(), out['timeline'].decode()
def ended_rows(state, source, slug): return {f['row_num'] for _, _, f in state.facts_on.get((source, slug), ()) if f.get('expired_at') and f.get('row_num') is not None}
def index_facts(state):
    state.facts_on = collections.defaultdict(list)
    for key, owner, f in state.each('facts'): state.facts_on[f['source_id'], f['source_markdown_slug']].append((key, owner, f))

CHILDREN = {
    'page_versions': ('version', lambda v: ({'revision': v.get('knowledge_revision'), 'title': v.get('title'), 'kind': v.get('type'), 'content_hash': v.get('content_hash')}, {'at': v.get('snapshot_at')})),
    'links': ('link', lambda l: ({'to': l.get('to_page_id'), 'kind': l.get('link_type'), 'context': l.get('context'), 'source': l.get('link_source'), 'form': l.get('link_kind'), 'origin': l.get('origin_page_id'), 'past': l.get('assertion_tense') == 'past'}, {'created_at': l.get('created_at')})),
    'timeline_entries': ('timeline_entry', lambda t: ({'source': t.get('source'), 'summary': t.get('summary'), 'detail': t.get('detail'), 'event_page': t.get('event_page_id')}, {'date': t.get('date'), 'created_at': t.get('created_at')})),
    'takes': ('take', lambda t: ({'claim': t.get('claim'), 'kind': t.get('kind'), 'holder': t.get('holder'), 'active': t.get('active')}, {'since': t.get('since_date'), 'until': t.get('until_date'), 'created_at': t.get('created_at')})),
}
blank = lambda v: '' if v in (None, 0, False, '') else v
def original(t, table, row_name, row, kept):
    """The whole row of the old brain, as the engine keeps it beside its own."""
    try: there = loads((kept or {}).get('postgres') or '')
    except ValueError: t.fail(row_name, 'the original row', 'there', 'missing', 'missing'); return None
    out = NOT_IN_ORIGINAL.get(table, set())
    for col in sorted(row.keys() | there.keys()):
        if col not in there:
            if col not in out: t.fail(row_name, col, row[col], 'missing', 'column_missing')
        elif col not in row: t.fail(row_name, col, 'missing', there[col], 'column_extra')
        elif col not in out or there[col] is not None: t.equal(row_name, col, plain(row[col]), plain(there[col]))
    t.compared += 1; return there


def move(ev, r):
    B, M, S = ev['before'], ev['moved'], 'move'; after = (M.header.get('copy_of') or {}).get('facts_after') or 0
    beside = collections.defaultdict(collections.Counter)   # rows that the engine keeps as they were, by table
    for kind in ('page', 'source', 'fact'):
        for _, _, row in M.each(kind):
            for table, rows in ((row.get('kept') or {}).get('rows') or {}).items(): beside[table].update(canon(loads(x)) if table != 'chunk_text' else x for x in rows)
    rows, fields, text, dates, marks, origin, tags = (r.tally(S, f'pages.{n}', w) for n, w in (('rows', 'every page, by its number'), ('fields', 'source, name, title, type, trust, revision, header'), ('text', 'text and timeline of each page, letter by letter'),
        ('saved_dates', 'created, updated, deleted'), ('visibility', 'no private page open, no open page private'), ('original_row', 'every column of the old row, kept beside the page'), ('tags', 'each tag where the engine reads it')))
    rows.numbers['rows'] = (B.count('pages'), M.count('page'))
    for key, _, p in B.each('pages'):
        q, name = M.get('page', key), f'pages {key}'; rows.same()
        if q is None: rows.fail(name, 'row', 'there', 'missing', 'missing'); continue
        body = M.get('body', key) or {}; hidden = bool(q.get('deleted_at')) and not p.get('deleted_at')
        for a, b in (('source_id', 'source'), ('slug', 'slug'), ('type', 'kind'), ('title', 'title'), ('content_hash', 'content_hash'), ('knowledge_revision', 'revision'), ('trust_tier', 'trust')): fields.equal(name, a, blank(p.get(a)), blank(q.get(b)))
        was, now = plain(p.get('frontmatter') or {}), plain(q.get('frontmatter') or {}); private = (was.pop('visibility', None) == 'private', now.pop('visibility', None) == 'private')
        # The tags have a table of their own in the old brain and are a field on the engine. Other tags than the old fields said are right there only if they are exactly those of the table.
        if was.get('tags') != now.get('tags') and sorted(now.get('tags') or []) == sorted(t['tag'] for _, t in B.of('tags', int(key))): was.pop('tags', None); now.pop('tags', None); fields.explained['the tags of the table, where the engine reads them'] += 1
        fields.equal(name, 'frontmatter', was, now); marks.same()
        if private[0] and not private[1]: marks.fail(name, 'visibility', 'private', 'open', 'got_wider')
        elif private[1] and not private[0]: marks.unknown(name, 'visibility', 'open', 'private', 'got_narrower')
        ended = ended_rows(B, p['source_id'], p['slug'])
        for part, want in zip(('truth', 'timeline'), text_of(B, p, int(key))):
            got = body.get(part) or ''; text.same()
            if want == got: continue
            (a, _), (b, _) = meaning(want, ended), meaning(got, ended)
            if a == b: text.explained['the row of a forgotten fact is struck in the copy'] += 1
            else: text.fail(name, part, want, got)
        for col in ('created_at', 'updated_at'): dates.date(name, col, p.get(col), q.get(col))
        if hidden: dates.unknown(name, 'deleted_at', None, q.get('deleted_at'), 'counts_as_deleted_there')
        else: dates.date(name, 'deleted_at', p.get('deleted_at'), q.get('deleted_at'))
        original(origin, 'pages', name, p, q.get('kept'))
        its = {t['tag'] for _, t in B.of('tags', int(key))}
        if its: tags.equal(name, 'tags', its, set((q.get('frontmatter') or {}).get('tags') or []), 'only_beside_the_page')
    for key, _, _ in M.each('page'):
        if B.get('pages', key) is None: rows.fail(f'pages {key}', 'row', 'missing', 'there', 'extra')
    rows.done('Every page is there under its number, and no other.', 'Pages are missing or extra.'); fields.done('The same.', 'Fields of a page differ.'); text.done('Every page says the same.', 'The text of a page differs.'); dates.done('The same.', 'A page has another date.')
    marks.done('The same.', 'A private mark differs.'); origin.done('Nothing of the old row is lost.', 'A column of the old row is missing or different.')
    tags.done('The same.', 'The engine keeps the tag only in the old row, for the owner, and not in the field it answers from. So nobody finds the page by its tag until the page is saved again.')

    for table, (kind, typed) in CHILDREN.items():
        rows, fields, dates, origin = (r.tally(S, f'{table}.{n}', w) for n, w in (('rows', 'every row, by its number and page'), ('fields', 'what each row says'), ('dates', 'the dates of each row'), ('original_row', 'every column of the old row')))
        rows.numbers['rows'] = (B.count(table), M.count(kind))
        def unshown(row):
            """Whether the words that a link was found in aren't in its page any more as they were. Only for a link that was read from a text."""
            p = B.get('pages', row.get('origin_page_id') or row.get('from_page_id')); return row.get('link_source') in (None, 'markdown', 'wikilink-resolved', 'mcp-remote-mention') and bool(p) and row['context'] not in re.sub(r'\s+', ' ', (p.get('compiled_truth') or '')+'\n'+(p.get('timeline') or ''))
        for key, page, row in B.each(table):
            name, got = f'{table} {key}', M.get(kind, f'{page}/{key}'); rows.same()
            if got is None:
                if beside[table][canon(row)]: rows.explained['kept beside its page, for the owner alone'] += 1
                else: rows.fail(name, 'row', 'there', 'missing', 'missing')
                continue
            said, when = typed(row)
            for f, want in said.items():
                fields.same()
                if plain(blank(want)) == plain(blank(got.get(f))): continue
                if f == 'context' and table == 'links' and not got.get(f) and unshown(row) and plain(loads((got.get('kept') or {}).get('postgres') or '{}').get(f)) == plain(want): fields.explained['the words around a link that no longer stand together in the page, such as those that go on behind a new table of facts. The old brain shows an agent none there either (worldLinkContexts), and the engine keeps them for the owner'] += 1
                elif f == 'context': fields.unknown(name, f, want, got.get(f), 'shown_differently')
                else: fields.fail(name, f, want, got.get(f))
            if table == 'takes':
                fields.equal(name, 'weight', single(row.get('weight')), single(got.get('weight')))
                next_ = next((int(k) for k, t in B.of('takes', page) if row.get('superseded_by') is not None and t.get('row_num') == row['superseded_by']), 0); fields.equal(name, 'replaced_by', next_, got.get('replaced_by') or 0)
            if table == 'page_versions':
                for part, want in zip(('truth', 'timeline'), text_of(B, row, page)): fields.equal(name, part, want, got.get(part) or '')
                a, b = plain(row.get('frontmatter') or {}), plain(got.get('frontmatter') or {}); private = (a.pop('visibility', None) == 'private', b.pop('visibility', None) == 'private'); fields.equal(name, 'frontmatter', a, b)
                if private[0] and not private[1]: fields.fail(name, 'visibility', 'private', 'open', 'got_wider')
                elif private[1] and not private[0]: fields.unknown(name, 'visibility', 'open', 'private', 'got_narrower')
            for f, want in when.items(): dates.date(name, f, want, got.get(f))
            original(origin, table, name, row, got.get('kept'))
        named = lambda n: next(((p.get('source') or p.get('source_id'), p['slug']) for p in (M.get('page', n), B.get('pages', n)) if p), None)
        # An old brain keeps a link whose page isn't there yet, or came later, in wanted_links, and connects it at its next `gbrain dream`. The engine can get it with the page that has it.
        waiting = collections.Counter((w['origin_page_id'], (w.get('target_source_id'), w.get('target_ref')), blank(w.get('link_type')) or 'mentions') for _, _, w in B.each('wanted_links')) if table == 'links' else {}
        for key, page, got in M.each(kind):
            old = B.get(table, key.split('/')[1])
            came = old is None and waiting and (page, named(got['to']) if got.get('to') else ((named(page) or (None,))[0], got.get('to_slug')), got.get('kind'))
            if came and waiting[came]: waiting[came] -= 1; rows.explained['a link that waited for its page in the old brain and came along with the page that has it'] += 1
            elif old is None or old.get(CHILD_OF[table]) != page: rows.fail(f'{table} {key}', 'row', 'missing', 'there', 'extra')
        rows.done('Every row is there under its number and on its page, and no other.', 'Rows are missing or extra.'); fields.done('The same.', 'A row says something else.'); dates.done('The same.', 'A row has another date.'); origin.done('Nothing of the old row is lost.', 'A column of the old row is missing or different.')

    rows, text, origin = (r.tally(S, f'content_chunks.{n}', w) for n, w in (('rows', 'every passage of the text a page has now'), ('text', 'the text of each passage, in the search or beside the page'), ('original_row', 'every column of the old row')))
    rows.numbers['rows'] = (B.count('content_chunks'), M.count('chunk')); there, vectors = {}, 0
    for key, page, c in M.each('chunk'):
        old = loads((c.get('kept') or {}).get('postgres') or '{}').get('id'); there[str(old)] = (page, c)
        if old is None or B.get('content_chunks', old) is None: rows.fail(f'chunk {key}', 'row', 'missing', 'there', 'extra')
    for key, page, c in B.each('content_chunks'):
        name = f'content_chunks {key}'; rows.same(); vectors += any(isinstance(v, dict) and '$md5' in v for k, v in c.items() if k.startswith('embedding'))
        if key not in there or there[key][0] != page:
            p = B.get('pages', page) or {}
            if c.get('body_generation') is not None or p.get('body_storage') == 'segmented': rows.unknown(name, 'row', 'there', 'missing', 'perhaps_of_an_older_text')
            else: rows.fail(name, 'row', 'there', 'missing', 'missing')
            continue
        got = there[key][1]; text.same(); p = B.get('pages', page) or {}
        if (got.get('text') or '') != c['chunk_text']:
            if ((got.get('kept') or {}).get('rows') or {}).get('chunk_text') != [c['chunk_text']]: text.fail(name, 'chunk_text', c['chunk_text'], got.get('text') or '')
            elif p.get('text_projection_revision') != p.get('knowledge_revision'): text.explained['of an older text, which the old brain\'s search shows nobody either; kept beside the page'] += 1
            else: text.explained['what search may not show everybody is taken out; the whole is kept beside the page'] += 1
        original(origin, 'content_chunks', name, c, got.get('kept'))
    rows.done('Every passage is there.', 'Passages are missing or extra.'); text.done('No passage is lost.', 'The text of a passage is lost.'); origin.done('Nothing of the old row is lost.', 'A column of the old row is missing or different.')
    r.add(S, 'content_chunks.embeddings', 'unknown' if vectors else 'empty', {'embeddings': vectors}, {'compared': 0}, 'The snapshot of the engine has no embeddings, so nobody compared them.' if vectors else 'The evidence has no such rows, so this shows nothing.')

    names = 'rows fields dates_in_force recorded_dates succession visibility original_row'.split()
    rows, fields, force, recorded, chain, marks, origin = (r.tally(S, f'facts.{n}', w) for n, w in zip(names, ('every fact, by its number', 'claim, kind, subject, page, confidence, trust', 'valid_from and valid_until', 'created_at and expired_at', 'which fact took whose place', 'no private fact open', 'every column of the old row')))
    rows.numbers['rows'] = (B.count('facts'), M.count('fact')); page_of = {(p['source_id'], p['slug']): int(k) for k, _, p in B.each('pages')}
    lost = lambda f: bool(f) and bool(f.get('expired_at')) and f.get('superseded_by') is None   # forgotten: no reader gets it
    for key, _, f in B.each('facts'):
        name, g = f'facts {key}', M.get('fact', after + int(key)); rows.same()
        if g is None: rows.fail(name, 'row', 'there', 'missing', 'missing'); continue
        for a, b in (('fact', 'text'), ('kind', 'kind'), ('source_id', 'source'), ('entity_slug', 'subject'), ('source_markdown_slug', 'on'), ('trust_tier', 'trust')): fields.equal(name, a, blank(f.get(a)), blank(g.get(b)))
        fields.equal(name, 'confidence', single(f.get('confidence')), single(g.get('confidence'))); fields.equal(name, 'page', page_of.get((f['source_id'], f.get('source_markdown_slug')), 0), g.get('page') or 0); fields.equal(name, 'in_file', f.get('row_num') is not None, g.get('in_file') or False)
        for col in ('valid_from', 'valid_until'): force.date(name, col, f.get(col), g.get(col))
        for col in ('created_at', 'expired_at'): recorded.date(name, col, f.get(col), g.get(col))
        if f.get('superseded_by') is not None:
            chain.same(); want = after + int(f['superseded_by']); got = g.get('superseded_by') or 0
            if want != got:
                if not got and lost(B.get('facts', f['superseded_by'])): chain.explained['the one that took its place was forgotten, so the engine names none; the old row does'] += 1
                else: chain.fail(name, 'superseded_by', want - after, got - after if got else None, 'lost' if not got else 'different')
        elif g.get('superseded_by'): chain.fail(name, 'superseded_by', None, g['superseded_by'] - after, 'extra')
        marks.same(); private = (f.get('visibility') != 'world', g.get('visibility') != 'world')
        if private[0] and not private[1]: marks.fail(name, 'visibility', 'private', 'world', 'got_wider')
        elif private[1] and not private[0]:
            if lost(f): marks.explained['a forgotten fact, which no reader gets on either side'] += 1
            else: marks.unknown(name, 'visibility', 'world', 'private', 'got_narrower')
        original(origin, 'facts', name, f, g.get('kept'))
    for key, _, _ in M.each('fact'):
        if B.get('facts', int(key) - after) is None: rows.fail(f'fact {key}', 'row', 'missing', 'there', 'extra')
    rows.done('Every fact is there under its number, and no other.', 'Facts are missing or extra.'); fields.done('The same.', 'A fact says something else.'); force.done('Every fact holds from and until the same moment.', 'A fact holds from or until another moment.'); recorded.done('The same.', 'A fact was recorded or ended at another moment.')
    chain.done('Every replaced fact still names what took its place.', 'A replaced fact doesn\'t name what took its place any more.'); marks.done('The same.', 'A private mark differs.'); origin.done('Nothing of the old row is lost.', 'A column of the old row is missing or different.')
    live_facts(r, S, ((f['source_id'], f.get('entity_slug') or '', f['fact'], f.get('valid_from'), f.get('valid_until')) for _, _, f in B.each('facts') if not f.get('expired_at')), ((g['source'], g.get('subject') or '', g['text'], g.get('valid_from'), g.get('valid_until')) for _, _, g in M.each('fact') if not g.get('expired_at')))

    for table, kind in (('sources', 'source'), ('access_members', 'member')):
        t = r.tally(S, f'{table}.rows', 'every row, with every column of the old one'); t.numbers['rows'] = (B.count(table), M.count(kind)); have = {row['id']: row for _, _, row in M.each(kind)}
        for key, _, row in B.each(table):
            t.same()
            if row['id'] not in have: t.fail(f'{table} {t.compared}', 'row', 'there', 'missing', 'missing')
            else: original(t, table, f'{table} {t.compared}', row, have.pop(row['id']).get('kept'))
        for _ in have: t.fail(table, 'row', 'missing', 'there', 'extra')
        t.done('The same.', 'Rows or columns differ.')
    for table in KEPT_WITH_PAGE + KEPT_WITH_ROW + KEPT_WITH_SOURCE:
        t = r.tally(S, f'{table}.kept', 'every row as it was, beside its page, fact or source'); want = collections.Counter(canon(row) for _, _, row in B.each(table)); t.numbers['rows'] = (sum(want.values()), sum(beside[table].values())); t.same(sum(want.values()))
        for row, n in (want - beside[table]).items(): t.fail(table, 'row', 'there', 'missing', 'missing')
        for row, n in (beside[table] - want).items(): t.fail(table, 'row', 'missing', 'there', 'extra')
        if want or beside[table]: t.done('Every row is kept.', 'Rows are missing or extra.')
    omissions(ev, r)


def omissions(ev, r):
    """Every table of the old brain with rows in it is compared, kept, or named here with the reason that gbrain's public code gives."""
    B, said = ev['before'], set((ev['moved'].header.get('copy_of') or {}).get('leave_out') or []); t = r.tally('move', 'tables.accounted_for', 'every table with rows is compared, or named as left behind'); kind_of = {x: k for k, all_ in LEFT_OUT.items() for x in all_}
    t.numbers['tables_with_rows'] = (len(+B.tables), len(+B.tables))
    for table, n in sorted((+B.tables).items()):
        t.same()
        if table in COMPARED or table in KEPT_WITH_PAGE + KEPT_WITH_ROW + KEPT_WITH_SOURCE: continue
        if table in NOT_NEEDED: r.omit('move', table, n, 'gbrain\'s public list NOT_NEEDED: logs, jobs, caches, settings'); continue
        kind = kind_of.get(table)
        if kind and kind in said: r.omit('move', table, n, f'left out by name: --leave-out {kind}')
        elif kind == 'skills' and only_ours(B): r.omit('move', table, n, 'only the skills that gbrain itself puts into a new brain (ONLY_OURS)')
        elif kind == 'episodes': t.unknown(table, 'rows', n, 0, 'perhaps_only_what_gbrain_put_there')
        elif kind: t.fail(table, 'rows', n, 0, 'left_behind_and_nobody_named_it')
        else: t.unknown(table, 'rows', n, 0, 'no_rule_for_this_table')
    t.done('Nothing stays behind without being named. See omissions.', 'Rows stayed behind and nobody was told.')
def only_ours(B):
    packs = {row.get('pack_id') for _, _, row in B.each('shared_skill_packs')}; revisions = {row.get('pack_id') for _, _, row in B.each('shared_skill_revisions')}
    return not B.count('shared_skill_members') and packs | revisions <= {OUR_PACK} and B.count('shared_skill_revisions') == sum(1 for _, _, h in B.each('shared_skill_heads') if not h.get('deleted')) and B.count('shared_skill_policy_audit') < 2


def live_facts(r, scope, before, after):
    """Facts about the same subject that are live at the same time. Whether they contradict each other nobody says here: only that no side dropped, added or settled one."""
    t = r.tally(scope, 'facts.live_side_by_side', 'the same live facts for each subject, also where there are several'); a, b = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
    for side, all_ in ((a, before), (b, after)):
        for source, subject, text, since, until in all_: side[source, subject][text] += 1
    several = lambda side: sum(1 for facts in side.values() if sum(facts.values()) > 1); t.numbers['live_facts'] = (sum(sum(x.values()) for x in a.values()), sum(sum(x.values()) for x in b.values())); t.numbers['subjects_with_several'] = (several(a), several(b))
    for i, subject in enumerate(sorted(a.keys() | b.keys()), 1):
        t.same()
        for text, n in (a[subject] - b[subject]).items(): t.fail(f'subject {i}', 'live facts', text, 'missing', 'missing')
        for text, n in (b[subject] - a[subject]).items(): t.fail(f'subject {i}', 'live facts', 'missing', text, 'extra')
    t.done('Every subject has the same live facts. Nothing was settled on the way.', 'A subject has other live facts.')


# Fields of a page that name other pages, and the kind of link each is in an old brain (FRONTMATTER_LINK_MAP in src/core/link-extraction.ts). For those of TURNED the link begins at the one who is named, and the engine keeps it on
# the page with the field, under the name of the field (TURNED in gbrain-query/src/links.rs, where it turns them too before it answers).
TURNED = {'key_people': 'works_at', 'partner': 'yc_partner', 'investors': 'invested_in', 'lead': 'led_round', 'attendees': 'attended', 'participants': 'attended', 'people': 'attended', 'speakers': 'attended', 'sources': 'discussed_in'}
STRAIGHT = {'company': 'works_at', 'companies': 'works_at', 'founded': 'founded', 'hosted_by': 'hosted_by', 'authored_by': 'authored_by', 'features': 'features', 'discusses': 'discusses', 'source': 'source', 'related': 'related_to', 'see_also': 'related_to', 'supersedes': 'supersedes'}
def back(ev, r):
    B, M, R, S = ev['before'], ev['moved'], ev['returned'], 'return'; W = ev.get('before_return')
    if W is None: W = M; r.doubt[S] = 'There is no before_return snapshot. So this is held against the brain right after the move, and nobody can say whether a difference is somebody\'s work or a loss.'
    after = (W.header.get('copy_of') or {}).get('facts_after') or 0; copied_to = W.header.get('copied_to') or 0
    called = collections.defaultdict(list)
    for key, _, p in W.each('page'): called[p['source'], p['slug']].append((not p.get('deleted_at'), p.get('updated_lsn') or 0, int(key)))
    current = {name: max(all_)[2] for name, all_ in called.items()}; name_of = {n: name for name, all_ in called.items() for _, _, n in all_}
    here = {(p['source_id'], p['slug']): (int(k), p) for k, _, p in R.each('pages')}; where = lambda source, slug: slug if source in (None, 'default') else f'{source}:{slug}'
    facts_of = {x.name: collections.defaultdict(list) for x in (M, W)}
    for x in (M, W):
        for key, _, f in x.each('fact'): facts_of[x.name][f.get('page') or 0].append(canon(f))
    whole = lambda x, n: (x.raw_of('page', n), x.raw_of('body', n), *(x.raw_of(k, n) for k in ('version', 'link', 'timeline_entry', 'take')), sorted(facts_of[x.name][n]))
    untouched = {n for n in current.values() if M.get('page', n) is not None and whole(M, n) == whole(W, n)}
    back_from = max((moment(p[c]) for _, _, p in W.each('page') for c in ('updated_at', 'deleted_at') if p.get(c)), default=None)

    rows, fields, text, saved, made, marks, tags = (r.tally(S, f'pages.{n}', w) for n, w in (('rows', 'every page that the engine has, by source and name, live or deleted as there, and no other'), ('fields', 'title, type, header'), ('text', 'text and timeline of each page'),
        ('updated_dates', 'when a page was last saved, or deleted'), ('created_dates', 'when a page was first saved'), ('visibility', 'no private page or row open'), ('tags', 'the tags of each page')))
    rows.numbers['names'] = (len(current), len(here))
    for i, (name, n) in enumerate(sorted(current.items()), 1):
        q, body = W.get('page', n), W.get('body', n) or {}; rows.same(); label = r.called(where(*name), f'page {n} there')
        if name not in here: rows.fail(label, 'row', 'there', 'missing', 'missing'); continue
        k, p = here[name]; label = r.called(where(*name), f'page {n} there', f'pages {k}'); reused = n > copied_to and B.get('pages', k) is not None
        if bool(q.get('deleted_at')) != bool(p.get('deleted_at')): rows.fail(label, 'deleted', 'deleted' if q.get('deleted_at') else 'live', 'deleted' if p.get('deleted_at') else 'live', 'deleted_or_not')
        for a, b in (('kind', 'type'), ('title', 'title')): fields.equal(label, b, blank(q.get(a)), blank(p.get(b)))
        a, b = plain(q.get('frontmatter') or {}), plain(p.get('frontmatter') or {}); said = a.pop('tags', None); b.pop('tags', None); private = (a.pop('visibility', None) == 'private', b.pop('visibility', None) == 'private')
        # The old engine writes both on any save, also without a move: a day in a header as its first moment, and the subtype that it reads from the page's name. Another day or another subtype differs.
        for key in [x for x, v in a.items() if isinstance(v, str) and re.fullmatch(r'\d{4}-\d\d-\d\d', v) and b.get(x) == f'{v}T00:00:00.000Z']: b[key] = a[key]; fields.explained['a day in a header, which the old engine keeps as the first moment of that day'] += 1
        for key in [x for x, v in a.items() if same_moment(v, b.get(x))]: b[key] = a[key]; fields.explained['a moment with a time zone in a header, which the old engine keeps as the same moment in UTC'] += 1
        if 'subtype' in b and 'subtype' not in a and b['subtype'] in (p.get('type'), ((B.get('pages', k) or {}).get('frontmatter') or {}).get('subtype')): del b['subtype']; fields.explained['the subtype, which the old engine reads from the name of a page'] += 1
        # Every save of the old engine looks for such texts, and the Rust engine doesn't. release-proof.ts holds the mark against a brain that never moved, in the stage of the way back.
        if 'content_flag' in b and 'content_flag' not in a and a == {x: y for x, y in b.items() if x != 'content_flag'}: del b['content_flag']; fields.explained['a warning mark (content_flag), which the old engine puts on such a text with every save'] += 1
        fields.equal(label, 'frontmatter', a, b, 'different'); marks.same()
        if private[0] and not private[1]: marks.fail(label, 'visibility', 'private', 'open', 'got_wider')
        elif private[1] and not private[0]: marks.unknown(label, 'visibility', 'open', 'private', 'got_narrower')
        ended = ended_rows(R, *name)
        for part, got in zip(('truth', 'timeline'), text_of(R, p, k)):
            want = body.get(part) or ''; text.same()
            if want == got: continue
            (x, mx), (y, my) = meaning(want, ended), meaning(got, ended)
            if x != y: text.fail(label, part, want, got); continue
            text.explained['the row of a forgotten fact is struck on one side, or marked otherwise'] += 1
            if any(mx.get(row) == 'private' and mark != 'private' for row, mark in my.items()): marks.fail(label, 'a row of its facts table', 'private', 'world', 'got_wider')
        if n not in untouched:
            saved.date(label, 'updated_at', q.get('updated_at'), p.get('updated_at'), back_from)
            if q.get('deleted_at') and p.get('deleted_at'): saved.date(label, 'deleted_at', q['deleted_at'], p['deleted_at'], back_from)
        made_ok = moment(p.get('created_at')) and moment(q.get('created_at')) and moment(p['created_at']) <= moment(q['created_at'])
        if reused and made_ok: made.same(); made.explained['the name was used before: the old row goes on, with the day it was first saved'] += date_change(q.get('created_at'), p.get('created_at')) is not None
        else: made.date(label, 'created_at', q.get('created_at'), p.get('created_at'))
        its = {t['tag'] for _, t in R.of('tags', k)}; want = set(said) if said is not None else {loads(t)['tag'] for t in ((q.get('kept') or {}).get('rows') or {}).get('tags', [])}
        more, at = its - want, '/'.join(name)
        # An old brain keeps a tag that is taken out of a header, also without a move. Where release-proof.ts tried that in a brain that never moved, its file decides: only the very same tags are explained, and none
        # when it couldn't be tried. Elsewhere, as in the random histories, it has to be a tag that the page had before the move: checks/compare asks one like that in each run. A tag that is missing always differs.
        if more and want <= its and (ALSO[at] == more if at in ALSO else more <= {t['tag'] for _, t in B.of('tags', k)}): tags.same(); tags.explained['a tag that was taken out of the header of a page stays, as in a brain that never moved'] += len(more)
        elif more and want <= its and at in ALSO and ALSO[at] is None: tags.unknown(label, 'tags', sorted(want), sorted(its), 'not_tried_without_a_move')
        elif its or want: tags.equal(label, 'tags', want, its)
    for name in sorted(here.keys() - current.keys()): rows.fail(r.called(where(*name), f'pages {here[name][0]}'), 'row', 'missing', 'there', 'extra')
    rows.done('Every page is there, live or deleted as on the engine, and no other.', 'Pages are missing, extra, or deleted on one side only.'); fields.done('The same.', 'Fields of a page differ.'); text.done('Every page says the same.', 'The text of a page differs.')
    saved.done('The same.', 'A page that was changed on the engine counts here as saved when it came back, not when somebody saved it.'); made.done('The same.', 'A page has another first day.'); marks.done('The same.', 'Something private is open here.'); tags.done('The same.', 'Tags differ.')

    def spoke(e):
        """Whether a link says that somebody took part in a conversation or meeting that was saved on the engine and names them. The old brain makes it from that page's text with any save, also without a move."""
        if e.get('link_type') != 'attended' or e.get('link_source') != 'markdown': return False
        who, at = R.get('pages', e['from_page_id']), R.get('pages', e['to_page_id'])
        return bool(who and at and not at.get('deleted_at') and blank(who.get('title')) and current.get((at['source_id'], at['slug'])) not in (None, *untouched) and (who['title'] in (at.get('compiled_truth') or '') or any(x in canon(at.get('frontmatter') or {}) for x in (who['title'], who['slug']))))
    def unbracketed(e):
        """Whether a link comes from a page's name that stands without brackets in a text that was saved on the engine. The old brain links it with any save, also without a move. The Rust engine doesn't."""
        if e.get('link_type') != 'mentions' or e.get('link_source') != 'markdown': return False
        at, to = R.get('pages', e['from_page_id']), R.get('pages', e['to_page_id'])
        if not at or not to or '/' not in to['slug'] or current.get((at['source_id'], at['slug'])) in (None, *untouched): return False
        text = '\n'.join((at.get('compiled_truth') or '', at.get('timeline') or '')); name = re.escape(to['slug'])
        return bool(re.search(rf'(?<![\w/\[(-]){name}(?![\w/\])|-])', text)) and not re.search(rf'\[\[{name}[\]|#]|\({name}(?:\.md)?[)#]', text)
    BARE = 'a page\'s name without brackets in a text that was saved on the engine: the old brain links it, as with any save without a move, and the Rust engine doesn\'t'
    def from_field(e):
        """Whether a link in the old brain is what a field of a page says that was saved on the engine: that field names the other page, and the link has the kind and the direction that an old brain gives it. It makes the same row
        when the owner saves that page there, without a move."""
        field, page = e.get('origin_field'), R.get('pages', e.get('origin_page_id') or 0)
        if e.get('link_source') != 'frontmatter' or not page or page.get('deleted_at') or current.get((page['source_id'], page['slug'])) in (None, *untouched): return False
        mine, other = (e['to_page_id'], e['from_page_id']) if field in TURNED else (e['from_page_id'], e['to_page_id']); named = R.get('pages', other) or {}; said = (page.get('frontmatter') or {}).get(field)
        names = {re.sub(r'^\[\[|(?:[|#].*)?\]\]$', '', str(x).strip()) for x in (said if isinstance(said, list) else [said])}
        return mine == e['origin_page_id'] and e.get('link_type') == {**TURNED, **STRAIGHT}.get(field) and bool(names & {named.get('slug'), blank(named.get('title'))} - {None})
    FIELD = 'a link that a field of the page names, in the words of the old brain, as when its owner saves the page there without a move'
    SPOKE = 'somebody who speaks in a conversation that was saved on the engine: the old brain links them to it, as with any save without a move'
    t = r.tally(S, 'untouched.whole_rows', 'pages that nobody changed on the engine: every column of every row about them, as before the move'); t.numbers['pages'] = (len(untouched), len(untouched))
    for n in sorted(untouched):
        its = B.get('pages', n)
        for table in ('pages', *CHILD_OF):
            a, b = (({k: canon(row) for k, row in x.of(table, n)} if table in CHILD_OF else {str(n): canon(x.get(table, n) or {})}) for x in (B, R))
            if table == 'tags': a, b = ({v: v for v in x.values()} for x in (a, b))
            if table == 'links':
                for key in [x for x, row in b.items() if x not in a and spoke(loads(row))]: del b[key]; t.explained[SPOKE] += 1
                for key in [x for x, row in b.items() if x not in a and from_field(loads(row))]: del b[key]; t.explained[FIELD] += 1
            different(t, table, a, b)
        a, b = ({k: canon(f) for k, _, f in x.facts_on.get((its['source_id'], its['slug']), ())} for x in (B, R)); different(t, 'facts', a, b)
    t.done('Exactly as they were.', 'Something about a page that nobody touched is different.')

    rows, texts, dates, marks = (r.tally(S, f'page_versions.{n}', w) for n, w in (('rows', 'every older version from before the move, as it was'), ('new', 'every version made on the engine, by its text'), ('new_dates', 'when each version made on the engine was saved'), ('visibility', 'who may read older versions')))
    seen = collections.defaultdict(list); rows.numbers['rows'] = (B.count('page_versions'), R.count('page_versions'))
    for key, page, v in R.each('page_versions'):
        if B.get('page_versions', key) is None: seen[page].append(v)
    for key, page, v in B.each('page_versions'):
        got, name = R.get('page_versions', key), f'page_versions {key}'; rows.same()
        if got is None:
            if W.get('page', page) is None: rows.unknown(name, 'row', 'there', 'missing', 'its_page_is_gone_there_too')
            else: rows.fail(name, 'row', 'there', 'missing', 'missing')
            continue
        a, b = plain(v), plain(got); private = tuple((x.get('frontmatter') or {}).pop('visibility', None) == 'private' for x in (a, b)); marks.same()
        for col in sorted(a.keys() | b.keys()):
            if a.get(col) != b.get(col): rows.fail(name, col, a.get(col), b.get(col))
        if private[0] and not private[1]: marks.fail(name, 'visibility', 'private', 'open', 'got_wider')
        elif private[1] and not private[0]:
            its = W.get('version', f'{page}/{key}') or {}
            if its.get('open') is not None: marks.explained['it still says what was forgotten since, so only the owner reads it'] += 1
            elif current.get(name_of.get(page)) != page: marks.explained['of a deleted page whose name another page has now'] += 1
            else: marks.unknown(name, 'visibility', 'open', 'private', 'got_narrower')
    for key, page, v in W.each('version'):
        if (v.get('kept') or {}).get('postgres'): continue
        texts.same(); at = here.get(name_of[page]); want = [meaning(v.get(p) or '', ())[0] for p in ('truth', 'timeline')]; ended = ended_rows(R, *name_of[page])
        found = [x for x in seen.get(at[0] if at else None, ()) if [meaning(x.get('compiled_truth') or '', ())[0], meaning(x.get('timeline') or '', ())[0]] == want] or [x for x in seen.get(at[0] if at else None, ()) if [meaning(x.get(c) or '', ended)[0] for c in ('compiled_truth', 'timeline')] == [meaning(v.get(p) or '', ended)[0] for p in ('truth', 'timeline')]]
        if not found: texts.fail(f'version {key} there', 'text', 'there', 'missing', 'missing'); continue
        best = next((x for x in found if not date_change(v.get('at'), x.get('snapshot_at'))), found[0]); dates.date(f'version {key} there', 'snapshot_at', v.get('at'), best.get('snapshot_at'), back_from)
    rows.done('Every older version is still there, as it was.', 'An older version is missing or different.'); texts.done('Every text that a page had on the engine is here.', 'A text that a page had on the engine is missing.'); dates.done('The same.', 'A version made on the engine has another date here.'); marks.done('Nothing private is open.', 'An older version is open that was private.')

    names = 'rows fields dates_in_force recorded_dates succession visibility forgotten'.split()
    rows, fields, force, recorded, chain, marks, gone = (r.tally(S, f'facts.{n}', w) for n, w in zip(names, ('every fact that the engine has, and no other', 'claim, kind, subject, page, confidence', 'valid_from and valid_until', 'created_at and expired_at', 'which fact took whose place', 'no private fact open', 'what was forgotten on the engine isn\'t live here')))
    taken, ident = set(), {}; new = collections.defaultdict(list); said = lambda source, slug, text: f'"{text if len(text) < 101 else text[:99]+"…"}" on {where(source, slug) if slug else "no page"}'
    for key, _, f in R.each('facts'):
        if B.get('facts', key) is None: new[f['source_id'], f.get('entity_slug') or '', f['fact']].append(key)
    for key, _, g in W.each('fact'):
        n = int(key)
        if n <= copied_to: ident[n] = str(n - after)
        else: same = new.get((g['source'], g.get('subject') or '', g['text'])) or []; ident[n] = same.pop(0) if same else None
    rows.numbers['rows'] = (W.count('fact'), R.count('facts'))
    for key, _, g in W.each('fact'):
        n = int(key); f = R.get('facts', ident[n]) if ident[n] else None; rows.same(); label = r.called(said(g['source'], g.get('on'), g['text']), f'fact {n} there')
        if f is None: rows.fail(label, 'row', 'there', 'missing', 'missing'); continue
        label = r.called(said(g['source'], g.get('on'), g['text']), f'fact {n} there', f'facts {ident[n]}'); taken.add(ident[n]); old = B.get('facts', ident[n]) if n <= copied_to else None
        for a, b in (('text', 'fact'), ('kind', 'kind'), ('source', 'source_id'), ('subject', 'entity_slug'), ('on', 'source_markdown_slug')): fields.equal(label, b, blank(g.get(a)), blank(f.get(b)))
        fields.equal(label, 'confidence', single(g.get('confidence')), single(f.get('confidence')))
        for col in ('valid_from', 'valid_until'):
            # The page's table has only the day of a forgotten fact, and the old brain reads it back from there at the next save of the page, also without a move. When it was forgotten stays in expired_at.
            if col == 'valid_until' and g.get(col) and moment(g[col]) == moment(g.get('expired_at')) == moment(f.get('expired_at')) and date_change(g[col], f.get(col)) == 'cut_to_the_day': force.same(); force.explained['the end of a forgotten fact is its day in the table of its page, and the old brain reads it from there when the page is saved again, as in a brain that never moved'] += 1
            else: force.date(label, col, g.get(col), f.get(col))
        for col in ('created_at', 'expired_at'): recorded.date(label, col, g.get(col), f.get(col))
        want = g.get('superseded_by') or 0
        if want or f.get('superseded_by') is not None:
            chain.same(); to = ident.get(want) or (str(want - after) if after < want <= copied_to else None); got = str(f['superseded_by']) if f.get('superseded_by') is not None else None
            if want and to is None: chain.unknown(label, 'superseded_by', f'fact {want} there', got, 'the_new_one_is_gone_there')
            elif (to if want else None) != got:
                if not want and old and str(old.get('superseded_by')) == got: chain.explained['as before the move; the engine doesn\'t name one that was forgotten'] += 1
                else: chain.fail(label, 'superseded_by', int(to) if want else None, int(got) if got else None, 'lost' if got is None else 'different')
        marks.same(); private = (g.get('visibility') != 'world', f.get('visibility') != 'world')
        if private[0] and not private[1]:
            if old and old.get('visibility') == 'world' and f.get('expired_at') and (M.get('fact', n) or {}).get('visibility') != 'world': marks.explained['a forgotten fact, marked as before the move; no reader gets it'] += 1
            else: marks.fail(label, 'visibility', 'private', 'world', 'got_wider')
        elif private[1] and not private[0]: marks.unknown(label, 'visibility', 'world', 'private', 'got_narrower')
    for key, _, f in B.each('facts'):
        if W.get('fact', after + int(key)) is not None: continue
        gone.same(); taken.add(key); now = R.get('facts', key)
        if now is not None and not now.get('expired_at'): gone.fail(r.called(said(f['source_id'], f.get('source_markdown_slug'), f['fact']), f'facts {key}'), 'expired_at', 'ended', 'live', 'came_back')
    bodies = {}
    for key, _, f in R.each('facts'):
        if key in taken: continue
        name = (f['source_id'], f.get('source_markdown_slug')); bodies.setdefault(name, fence_rows((W.get('body', current.get(name)) or {}).get('truth')))
        if f.get('expired_at') and any(x['struck'] and x['claim'].replace('\\|', '|') == f['fact'] for x in bodies[name]): gone.same(); rows.explained['said and forgotten again on the engine: the page there has its struck row, and it isn\'t live here'] += 1
        else: rows.fail(r.called(said(f['source_id'], f.get('source_markdown_slug'), f['fact']), f'facts {key}'), 'row', 'missing', 'live' if not f.get('expired_at') else 'ended', 'extra')
    want = collections.Counter(canon(x) for _, _, x in B.each('fact_withdrawals')); have = collections.Counter(canon(x) for _, _, x in R.each('fact_withdrawals')); gone.same(sum(want.values()))
    for _ in (want - have): gone.fail('fact_withdrawals', 'row', 'there', 'missing', 'mark_lost')
    rows.done('Every fact is there, and no other.', 'Facts are missing or extra.'); fields.done('The same.', 'A fact says something else.'); force.done('Every fact holds from and until the same moment.', 'A fact holds from or until another moment than on the engine.')
    recorded.done('The same.', 'A fact was recorded or ended at another moment.'); chain.done('Every replaced fact names what took its place.', 'A fact was replaced on the engine, and here it doesn\'t name what took its place.'); marks.done('Nothing private is open.', 'A private fact is open here.'); gone.done('It stays forgotten.', 'A forgotten fact is back, or the mark that keeps it away is gone.')
    live_facts(r, S, ((g['source'], g.get('subject') or '', g['text'], g.get('valid_from'), g.get('valid_until')) for _, _, g in W.each('fact') if not g.get('expired_at')), ((f['source_id'], f.get('entity_slug') or '', f['fact'], f.get('valid_from'), f.get('valid_until')) for _, _, f in R.each('facts') if not f.get('expired_at')))

    former, wanted = collections.Counter(), (collections.Counter(), collections.Counter()); changed = {here[name][0] for name, n in current.items() if name in here and n not in untouched}
    slug = lambda x, n: next(((p.get('source') or p.get('source_id'), p['slug']) for p in [x.get('page' if x is W else 'pages', n)] if p), None)
    mine_of = lambda x, e: {'name': slug(x, e['to_page_id']), 'kind': e.get('link_type'), 'source': e.get('link_source')}
    ways = {'timeline_entries': ('timeline_entry', lambda e: (str(e.get('date')), blank(e.get('source')), blank(e.get('summary')), blank(e.get('detail'))), lambda e: e), 'takes': ('take', lambda e: (blank(e.get('claim')), blank(e.get('kind')), blank(e.get('holder')), bool(e.get('active')), single(e.get('weight')), str(moment(e.get('since'))), str(moment(e.get('until')))), lambda e: {**e, 'since': e.get('since_date'), 'until': e.get('until_date')}),
        'links': ('link', lambda e: (e['name'], blank(e.get('kind')), blank(e.get('source'))), lambda e: mine_of(R, e))}
    for table, (kind, there, mine) in ways.items():
        t = r.tally(S, f'{table}.rows', 'every row on every page that the engine has, by what it says and its dates'); of = lambda at: f"{table} {'from' if table == 'links' else 'of'} {'' if at[0] in (None, 'default') else r.show(at[0])+':'}{r.show(at[1])}" if at else table; a, b = collections.Counter(), collections.Counter(); fields_of = {}
        for key, page, e in W.each(kind):
            if table == 'links':
                if not e.get('to'):
                    if current[name_of[page]] == page: wanted[0][name_of[page], blank(e.get('to_slug')), blank(e.get('kind'))] += 1
                    continue   # a link to a page that isn't there: the old brain keeps those in wanted_links
                e['name'] = slug(W, e['to'])
            if current[name_of[page]] == page:
                a[name_of[page], there(e)] += 1
                if table == 'links' and e.get('source') == 'frontmatter': fields_of[name_of[page], there(e)] = (e.get('kept') or {}).get('origin_field')
            elif R.get(table, key.split('/')[1]) is None: former[table] += 1
        for key, page, e in R.each(table): b[slug(R, page), there(mine(e))] += 1
        t.same(sum(a.values())); t.numbers['rows'] = (sum(a.values()), sum(b.values()))
        if table == 'links':   # the same two pages and the same kind are one connection, whichever way it was found
            pairs = lambda all_: {(at, row[:2]) for at, row in all_}; lost, more = pairs(a) - pairs(b), pairs(b) - pairs(a)
            # A link in what an agent saved gets two rows in an old brain, also without a move: `mcp-remote-mention` right after the save, and `markdown` once gbrain has read the text of the page. When it reads
            # the page again, the second goes if the page that it leads to is deleted. Both rows are one connection, and the agent's stays. Only these are explained: the same row twice isn't, nor is a link that is gone.
            # When the page is saved again with that link in another sentence, the engine keeps the row from the text alone, and the old brain has the agent's from before as well, as one that never moved does.
            one = lambda x: x[1][2] == 'markdown' and a[agents := (x[0], (*x[1][:2], 'mcp-remote-mention'))] == b[agents] == 1; is_deleted = lambda name: bool(name in current and (W.get('page', current[name]) or {}).get('deleted_at') and name in here and here[name][1].get('deleted_at'))
            late = {x for x in b - a if a[x] == 0 and b[x] == 1 and one(x)}; dropped = {x for x in a - b if a[x] == 1 and b[x] == 0 and one(x) and is_deleted(x[1][0])}
            stood = collections.Counter((slug(B, page), there(mine(e) | {'name': slug(B, e['to_page_id'])})) for _, page, e in B.each(table)); text = lambda x: (x[0], (*x[1][:2], 'markdown'))
            # What kind of link it is, the old brain reads from the words around it whenever it reads a page, also without a move: "works at [[companies/x]]". The engine calls the same link a plain mention, as
            # GBrain's guide says. So the kind is explained where the text that was saved on the engine still has that link, and the engine has it as a mention from that text. Any other kind, source or target isn't.
            as_mention = lambda x: (x[0], (x[1][0], 'mentions', 'markdown')); says = lambda x: x[0] in here and str(x[1][0][1]) in (here[x[0]][1].get('compiled_truth') or '')
            typed = {x for x in b - a if x[1][1] in ('founded', 'invested_in', 'advises', 'works_at') and x[1][2] == 'markdown' and a[x] == 0 and b[x] == a[as_mention(x)] == 1 and says(x)}; mentioned = {as_mention(x) for x in typed}
            if typed: t.explained['what kind of link it is, which the old brain reads from the words around it, as in a brain that never moved. The engine has the same link as a mention'] += len(typed)
            lost -= {(at, row[:2]) for at, row in mentioned}; more -= {(at, row[:2]) for at, row in typed}
            kept = {x for x in b - a if x[1][2] == 'mcp-remote-mention' and a[x] == 0 and b[x] == stood[x] == a[text(x)] == 1 and (b[text(x)] == 1 or text(x) in mentioned)}
            if kept: t.explained['the agent\'s row of a link that is still in the page, from before the move. A brain that never moved has it too'] += len(kept)
            if late: t.explained['the brain moved before it had read the text of a page that an agent saved, and it adds the row for that link now'] += len(late)
            if dropped: t.explained['the row from the text of a link to a deleted page, which goes when the page is saved again'] += len(dropped)
            # The same, when the brain moved before it had read the text: then the engine has that link as the agent's mention alone.
            agents_ = lambda x: (x[0], (x[1][0], 'mentions', 'mcp-remote-mention'))
            heard = {x for x in (b - a).keys() - typed if x[1][1] in ('founded', 'invested_in', 'advises', 'works_at') and x[1][2] == 'markdown' and a[x] == a[as_mention(x)] == 0 and b[x] == a[agents_(x)] == b[agents_(x)] == 1 and says(x)}
            if heard: t.explained['what kind of link it is, which the old brain reads from the words around it, as in a brain that never moved. The engine has the same link as a mention'] += len(heard)
            more -= {(at, row[:2]) for at, row in heard}
            # A link that a field names: `investors` on a deal is `investors` on the engine and `invested_in`, from the company to the deal, in the old brain. Each row of the old brain is held against the page's own field.
            named = collections.Counter((slug(R, page), there(mine(e))) for _, page, e in R.each(table) if from_field(e)); fielded = {x for x in b - a if a[x] == 0 and b[x] == named[x] == 1}
            turned = {x for x in a if fields_of.get(x) in TURNED and x[1][1] == fields_of[x] and named[x[1][0], (x[0], TURNED[fields_of[x]], 'frontmatter')] == 1}
            if fielded: t.explained[FIELD] += len(fielded)
            lost -= {(at, row[:2]) for at, row in turned}; more -= {(at, row[:2]) for at, row in fielded}
            # One whose page comes later waits under the name of its field, and has no kind until the next gbrain dream.
            asks = {(slug(R, e['origin_page_id']), (e.get('target_source_id'), e.get('target_ref')), str(e.get('context')).split(':')[0]) for _, _, e in R.each('wanted_links') if e.get('producer') == 'frontmatter' and not e.get('link_type')}
            later = {x for x in a if (x[0], x[1][:2]) in lost and fields_of.get(x) and (x[0], x[1][0], fields_of[x]) in asks}; lost -= {(at, row[:2]) for at, row in later}
            if later: t.explained['a link to a page that came after it waits in wanted_links until the next gbrain dream, as it does on the old engine without a move'] += len(later)
            for at, row in sorted((b - a).keys() - late - kept - typed - heard - fielded, key=str):
                if (at, row[:2]) in more: continue
                if a[at, row]: t.fail(of(at), 'row', 'once', row, 'twice')   # found the same way as the one that is there: no old brain writes that row again by itself
                else: t.unknown(of(at), 'row', 'once', row, 'the_same_connection_is_there_once_more')
            for at, row in sorted((a - b).keys() - dropped - mentioned - turned - later, key=str):
                if (at, row[:2]) not in lost: t.unknown(of(at), 'row', row, 'found in another way', 'recorded_otherwise')
            waits = {(slug(R, e['origin_page_id']), ((e.get('target_source_id'), e.get('target_ref')), blank(e.get('link_type')))) for _, _, e in R.each('wanted_links')} & lost
            # Not so when the page that it leads to was made on the engine before this one was last saved there: saved in that order, a brain that never moved has the link at once. The way back saves the pages from before
            # the move first, so the link waits for its page here. The engine counts in whole seconds: within the same one nobody knows which save came first, and the link counts as explained.
            known_ = {(x['source_id'], x['slug']) for _, _, x in B.each('pages')}; of_page = lambda name, key: moment(((name in current and W.get('page', current[name])) or {}).get(key))
            first = {x for x in waits if x[1][0] not in known_ and (made := of_page(x[1][0], 'created_at')) and (saved := of_page(x[0], 'updated_at')) and made < saved}
            for at, row in sorted(first, key=str): t.fail(of(at), 'row', row, 'waits for the next gbrain dream', 'until_dream')
            lost -= waits
            if waits - first: t.explained['a link to a page that came after it waits in wanted_links until the next gbrain dream, as it does on the old engine without a move'] += len(waits - first)
            # The way back saves the pages first and deletes the others afterwards. So a link to a page that had been deleted on the engine before this one was saved there finds that page once more, and stays with it:
            # there it waited for its page. A brain that never moved has the same row for each link to a page that was deleted after the link was saved. Only for a page that is deleted on both sides, and a link that the engine has too.
            parted = {x for x in more if is_deleted(x[1][0]) and (x[0], blank(x[1][0][1]), x[1][1]) in wanted[0]}; more -= parted
            if parted: t.explained['a link to a page that was deleted on the engine. It stays with the deleted page here, as in a brain that never moved when that page is deleted after the link was saved'] += len(parted)
            was = {(slug(B, page), row[:2]) for _, page, e in B.each('links') for row in [there(mine_of(B, e))]}; again = more & was; more -= again   # it was there before the move, went on the engine, and is there again
            for at, row in sorted(again, key=str): t.fail(of(at), 'row', 'missing', row, 'back_again')
            spoken = more & {(slug(R, page), there(mine(e))[:2]) for _, page, e in R.each(table) if spoke(e)}; more -= spoken
            if spoken: t.explained[SPOKE] += len(spoken)
            bare = more & {(slug(R, page), there(mine(e))[:2]) for _, page, e in R.each(table) if unbracketed(e)}; more -= bare
            if bare: t.explained[BARE] += len(bare)
            a, b = (collections.Counter(x) for x in (lost, more))
        if table == 'timeline_entries':   # `[Source: who, 2026-03-01]` in the text: the old engine makes an entry of it, and the Rust engine doesn't. So the entry comes with the way back, and one whose sentence went on the engine goes with it.
            cited = {x for x in a.keys() | b.keys() if x[1][3] == f'Source: {x[1][1]}' and x[0] in here}; says = {x for x in cited if in_a_source(here[x[0]][1], *x[1][:3])}; at_last = {x for x in b - a if x in says and (a[x], b[x]) == (0, 1)}; at_first = {x for x in a - b if x in cited - says and (a[x], b[x]) == (1, 0)}
            for at, row in sorted(at_last, key=str): t.fail(of(at), 'row', 'missing', row, 'a_dated_source_that_the_engine_did_not_read')
            for at, row in sorted(at_first, key=str): t.fail(of(at), 'row', row, 'missing', 'of_a_sentence_that_went_on_the_engine')
            a, b = (collections.Counter({x: n for x, n in all_.items() if x not in at_last | at_first}) for all_ in (a, b))
            # Two lines of one day that differ in white space alone are one entry for the old engine, also without a move, and the Rust engine has that entry twice. Only where both lines are still in the page.
            as_one = {x for x in a - b if (a[x], b[x]) == (2, 1) and x[0] in here and two_lines(here[x[0]][1], *x[1][:3])}; a.subtract(as_one)
            if as_one: t.explained['an entry whose line is in the page twice, with other white space. The old brain has one row for both, as in a brain that never moved'] += len(as_one)
        for (at, row), n in (a - b).items(): t.fail(of(at), 'row', row, 'missing', 'missing')
        for (at, row), n in (b - a).items(): t.fail(of(at), 'row', 'missing', row, 'extra')
        if former[table] and table == 'links': t.explained['a link of a deleted page whose name another has. The old brain has one row for both, and the links in it are those of the page that is there'] += former[table]
        elif former[table]: t.unknown(table, 'row', former[table], 'missing', 'of_a_deleted_page_whose_name_another_has')
        t.done('The same.', 'Rows are missing, extra or different.')
    t = r.tally(S, 'wanted_links.rows', 'every link of a changed page to a page that isn\'t there'); known = set(wanted[0]) | {(at, to[1], kind) for at, (to, kind) in waits} | {(at, row[0][1], blank('')) for at, row in later}
    for _, _, e in R.each('wanted_links'):
        if e.get('origin_page_id') in changed: wanted[1][slug(R, e['origin_page_id']), blank(e.get('target_ref')), blank(e.get('link_type'))] += 1
    for name, n in current.items():   # the engine keeps those it was given as they were, and a link to a page that was deleted stays a link there
        for x in (((W.get('page', n) or {}).get('kept') or {}).get('rows') or {}).get('wanted_links', []): known.add((name, loads(x)['target_ref'], blank(loads(x).get('link_type'))))
        for _, e in W.of('link', n):
            to = e.get('to') and W.get('page', e['to'])
            if to and to.get('deleted_at'): known.add((name, to['slug'], blank(e.get('kind'))))
    t.same(len(wanted[0])); t.numbers['rows'] = tuple(len(x) for x in wanted)
    for _, *row in sorted(set(wanted[0]) - set(wanted[1]) - {(at, blank(row[0][1]), row[1]) for at, row in parted}, key=str): t.fail('wanted_links', 'row', row, 'missing', 'missing')
    for _, *row in sorted(set(wanted[1]) - known, key=str): t.fail('wanted_links', 'row', 'missing', row, 'extra')
    t.done('The same.', 'Rows are missing or extra.')
    t = r.tally(S, 'tables.left_in_the_old_brain', 'what never moved is still there: every row of every table that the engine doesn\'t take, but for what the old brain works out again from the text of a changed page')
    by_name = {(p['source_id'], p['slug']): str(k) for k, _, p in R.each('pages') if int(k) in changed}
    for table in sorted(set(B.tables) | set(R.tables)):
        if table in COMPARED or table in ('tags', 'fact_withdrawals'): continue
        if table in NOT_NEEDED:
            if B.count(table) or R.count(table): r.omit('return', table, R.count(table), 'the old brain\'s own logs, jobs, caches and settings: not compared')
            continue
        # The aliases of a page are taken away and written again with every save, under new numbers. Where its header names the same ones as before, each has to be there; where it names others, the old brain made them from that text.
        header = lambda s, x: ((s.get('pages', by_name.get((x.get('source_id'), x.get('slug')))) or {}).get('frontmatter') or {}).get('aliases') if table == 'page_aliases' and (x.get('source_id'), x.get('slug')) in by_name else None
        again = lambda x: table == 'page_aliases' and x.get('origin') == 'frontmatter' and (x.get('source_id'), x.get('slug')) in by_name
        # What two pages have to do with each other is worked out again when one of them is saved. The row stays, and says when that was.
        anew = lambda x: table == 'link_relationships' and bool({x.get('from_page_id'), x.get('to_page_id')} & changed)
        # A page that was saved on the engine may say something else about the other one: "no longer works at". Then the old brain has other evidence for the row and works out what holds now, as in a brain that never moved. The row itself has to be there.
        which = lambda x: {c: x.get(c) for c in ('source_id', 'from_page_id', 'to_page_id', 'link_type', 'scope')}; proof = [{canon(which(x)): x.get('evidence_hash') for _, _, x in s.each(table)} if table == 'link_relationships' else {} for s in (B, R)]
        other = lambda x: anew(x) and x.get('from_page_id') in changed and None not in (said := [one.get(canon(which(x))) for one in proof]) and said[0] != said[1]
        # One more sentence or field that says the same is other evidence too, and ends nothing: what holds now may differ only where more or less is said about the past, or a date is.
        then = [{canon(which(x)): [x.get(c) for c in ('undated_past', 'first_start', 'last_start', 'last_end')] for _, _, x in s.each(table)} if table == 'link_relationships' else {} for s in (B, R)]
        now = lambda x: which(x) if then[0][canon(which(x))] != then[1][canon(which(x))] else {**which(x), **{c: x.get(c) for c in ('status_now', 'disputed', 'retired_at')}}
        plainly = lambda x: {c: v for c, v in x.items() if c not in ('id', 'created_at')} if again(x) else now(x) if other(x) else {c: v for c, v in x.items() if c != 'refreshed_at'} if anew(x) else x
        if n := sum(other(x) for _, _, x in R.each(table)): t.explained['what a page that was saved on the engine says now about another one, which the old brain works out again from its text, as in a brain that never moved'] += n
        want, have = (collections.Counter(canon(plainly(x)) for _, _, x in s.each(table) if not (again(x) and header(B, x) != header(R, x)) and not (table == 'wanted_links' and x.get('origin_page_id') in changed)) for s in (B, R)); t.same(sum(want.values()))
        for x, n in (want - have).items():
            if table == 'write_gate_receipts' and loads(x).get('target_table') == 'pages' and int(loads(x).get('target_id') or 0) in changed: t.explained['a receipt of the write gate goes when its page is saved again, as in a brain that never moved'] += n; continue
            for _ in range(n): t.unknown(table, 'row', 'there', 'missing', 'changed_or_gone')
    t.done('All there.', '')
    t = r.tally(S, 'sources.rows', 'every source, with every column'); a, b = ({k: canon(x) for k, _, x in s.each('sources')} for s in (B, R)); different(t, 'sources', a, b, True); t.done('The same.', 'Sources differ.')


def different(t, table, a, b, doubtful=False):
    for key in sorted(a.keys() | b.keys()):
        t.same(); name = f'{table} {key}' if key.isdigit() else table
        if key not in b: t.fail(name, 'row', 'there', 'missing', 'missing')
        elif key not in a: t.fail(name, 'row', 'missing', 'there', 'extra')
        elif a[key] != b[key]:
            x, y = json.loads(a[key]), json.loads(b[key])
            for col in sorted(x.keys() | y.keys()):
                if x.get(col) != y.get(col): (t.unknown(name, col, x.get(col), y.get(col), 'changed') if doubtful else t.fail(name, col, x.get(col), y.get(col)))


ALSO = {}   # --also-without-a-move: page -> its tags that are there again without a move too, or None when that couldn't be tried
def run(folder, show_text=False):
    folder, r = Path(folder), Report(show_text); info = {'folder': folder.name}
    with tempfile.TemporaryDirectory(prefix='parity-') as tmp:
        db = sqlite3.connect(os.path.join(tmp, 'rows')); db.executescript('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE TABLE rows (state TEXT, kind TEXT, key TEXT, owner INTEGER, data TEXT, UNIQUE (state, kind, key)); CREATE INDEX owned ON rows (state, kind, owner);')
        try:
            try: raw = (folder/'manifest.json').read_bytes(); manifest = json.loads(raw)
            except (OSError, ValueError) as e: raise Blocked(f'manifest.json: {type(e).__name__}')
            r.key = hashlib.sha256(raw).digest()
            if manifest.get('format') != FORMAT or not re.fullmatch('[0-9a-f]{12,40}', str(manifest.get('revision'))): raise Blocked('manifest.json: another format, or no revision')
            r.revision = manifest['revision']; states = manifest.get('states') or {}; info |= {'rehearsal': manifest.get('rehearsal'), 'revision': r.revision, 'engine_sha256': manifest.get('engine_sha256'), 'rules_from': RULES_FROM, 'states': {}}
            missing = [s for s in NEEDED if s not in states]
            if missing: raise Blocked(f'these snapshots are missing: {", ".join(missing)}')
            if set(states) - set(STATES): raise Blocked('manifest.json names a state that this tool doesn\'t know')
            ev = {}
            for name in STATES:
                if name not in states: continue
                path = folder/str(states[name].get('file')); ev[name] = State(db, name)
                if path.parent != folder or not path.is_file(): raise Blocked(f'{name}: its file isn\'t in this folder')
                if not re.fullmatch('[0-9a-f]{64}', str(states[name].get('sha256'))): raise Blocked(f'{name}: manifest.json has no sha256 of it')
                sha = ev[name].load(path, states[name]['sha256']); h = ev[name].header; info['states'][name] = {'sha256': sha, 'rows': sum(ev[name].tables.values()), 'engine': h.get('engine')}
                if (h.get('revision'), h.get('rehearsal')) != (manifest['revision'], manifest.get('rehearsal')): raise Blocked(f'{name} is of revision {h.get("revision")}, rehearsal {h.get("rehearsal")}. The others are of {manifest["revision"]}, {manifest.get("rehearsal")}. Snapshots of different runs are no rehearsal.')
            r.add('evidence', 'evidence.whole', 'pass', {'states': list(info['states'])}, info['states'], 'Every file is whole, is the one in manifest.json, and is of one revision and one rehearsal.')
            brains = {s: next((x['brain_id'] for _, _, x in ev[s].each('persistence_brain')), None) for s in ('before', 'returned')} | {s: (ev[s].header.get('copy_of') or {}).get('brain') for s in ('moved', 'before_return') if s in ev}
            r.add('evidence', 'evidence.one_brain', 'pass' if len(set(brains.values())) == 1 and None not in brains.values() else 'blocked' if len(set(brains.values()) - {None}) > 1 else 'unknown', {'brains': 1}, {'brains': len(set(brains.values()) - {None}), 'without_a_name': sorted(k for k, v in brains.items() if v is None)}, 'All snapshots name the same brain.' if len(set(brains.values())) == 1 else 'The snapshots don\'t name the same brain.')
            if r.checks[-1]['status'] == 'blocked': raise Blocked('the snapshots are of different brains')
            for s in ('before', 'returned'): index_facts(ev[s])
            move(ev, r); back(ev, r)
        except Blocked as e: r.add('evidence', 'evidence.usable', 'blocked', {'usable': True}, {'usable': False}, str(e))
        finally: db.close()
    order = ('blocked', 'fail', 'unknown', 'pass'); verdict = lambda checks: next((s for s in order if any(c['status'] == s for c in checks)), 'unknown')
    scopes = {s: verdict([c for c in r.checks if c['scope'] == s]) for s in ('evidence', 'move', 'return')} if not any(c['status'] == 'blocked' for c in r.checks) else {'evidence': 'blocked', 'move': 'blocked', 'return': 'blocked'}
    return {'format': REPORT, 'tool_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), 'verdict': verdict(r.checks), 'verdicts': scopes, 'evidence': info, 'summary': dict(collections.Counter(c['status'] for c in r.checks)), 'shows_nothing_about': [f"{c['scope']}: {c['check']}" for c in r.checks if c['status'] == 'empty'],
            'not_covered': NOT_COVERED, 'checks': r.checks, 'omissions': r.omissions}


STAGE = {'pass': 'verified', 'fail': 'failed', 'unknown': 'blocked', 'blocked': 'blocked'}
def stages(result):
    """The same in the words of release-proof.ts, for its --evidence: one stage for each half, named rows as findings."""
    out = []
    for scope in ('evidence', 'move', 'return'):
        its = [c for c in result['checks'] if c['scope'] == scope]; bad = [c for c in its if c['status'] in ('fail', 'unknown', 'blocked')]; status = STAGE[result['verdicts'][scope]]
        findings = [{'kind': how, 'name': f"{c['check']}: {e['row']}", 'what': f"{e['field']}: expected {json.dumps(e['expected'], ensure_ascii=False)}, observed {json.dumps(e['observed'], ensure_ascii=False)}"} for c in bad for e in c.get('examples', []) for how in [e['how']]]
        out.append({'stage': f'rows, {scope}', 'status': status, 'why': ' '.join(c['reason'] for c in bad)[:900] or ('Every row that this evidence has is the same.' if its else 'Not looked at, because the evidence can\'t be used.'), 'findings': findings,
            'evidence': {'rehearsal': result['evidence'].get('rehearsal'), 'states_sha256': {k: v['sha256'] for k, v in (result['evidence'].get('states') or {}).items()}, 'checks': {c['check']: c['status'] for c in its}, 'shows_nothing_about': [c['check'] for c in its if c['status'] == 'empty'], 'left_behind': {o['what']: o['rows'] for o in result['omissions'] if o['scope'] == scope}}})
    return {'schema': 'gbrain-release-proof/1', 'subject': {'revision': result['evidence'].get('revision'), 'engine_sha256': result['evidence'].get('engine_sha256')}, 'stages': out}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument('folder', type=Path); p.add_argument('--out', type=Path); p.add_argument('--stages', type=Path, help='writes the result for release-proof.ts --evidence too'); p.add_argument('--show-text', action='store_true', help='names and texts from the brain in the report: for public evidence only'); p.add_argument('--also-without-a-move', type=Path, help='tags that are there again, tried in a brain that never moved (release-proof.ts)'); o = p.parse_args()
    if o.also_without_a_move: ALSO.update({one['name']: None if one['tags'] is None else set(one['tags']) for one in json.loads(o.also_without_a_move.read_text(encoding='utf-8'))})
    if not o.folder.is_dir(): p.error(f'{o.folder} is no folder')
    result = run(o.folder, o.show_text); text = json.dumps(result, indent=1, ensure_ascii=False)
    if o.out: o.out.write_text(text + '\n', encoding='utf-8')
    else: print(text)
    if o.stages: o.stages.write_text(json.dumps(stages(result), indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
    for c in result['checks']:
        if c['status'] in ('fail', 'unknown', 'blocked'): print(f"{c['status']:8}{c['scope']}: {c['check']}: {c['reason']} {json.dumps(c['observed'].get('different') or c['observed'].get('undecided') or {})}", file=sys.stderr)
    print(f"{result['verdict']}: {result['summary']}", file=sys.stderr); return {'pass': 0, 'fail': 1}.get(result['verdict'], 3)

if __name__ == '__main__': sys.exit(main())
