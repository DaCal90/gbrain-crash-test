// The programs this tool starts, and an agent connected to a brain over MCP (stdio), as Claude Code or Codex would be.
import { spawn, type ChildProcess } from 'node:child_process';
import { cut } from './text.ts';

/** Every program that is still running, or that left something running, by the home folder of its brain. Each heads a process group of its own. */
const running = new Map<number, { home: string; ended?: true }>();
let over = false;
export function start(command: readonly string[], env: Record<string, string>, cwd: string, stdin: 'pipe' | 'ignore'): ChildProcess {
  if (over) throw new Error('this tool was stopped');
  const child = spawn(command[0]!, command.slice(1), { cwd, env, stdio: [stdin, 'pipe', 'pipe'], detached: true }), { pid } = child;
  if (pid) {
    running.set(pid, { home: env.HOME! });
    child.once('exit', () => { if (groupLives(pid)) running.set(pid, { home: env.HOME!, ended: true }); else running.delete(pid); });
  }
  return child;
}
function groupLives(pid: number): boolean { try { return process.kill(-pid, 0); } catch { return false; } }
/** kill -9 on a program and everything it started. */
export function killGroup(pid: number): void { try { process.kill(-pid, 'SIGKILL'); } catch { /* it ended by itself */ } }
/** The same for every program of the brains below a folder. */
export function killBelow(folder: string): void {
  // The last one started goes first: an agent that sees its host gone would start another one.
  for (const [pid, { home, ended }] of [...running].reverse()) if (`${home}/`.startsWith(`${folder}/`)) { killGroup(pid); if (ended) running.delete(pid); }
}
/** Ctrl-C: end them all and start no more. */
export function stopAll(): void { over = true; killBelow(''); }
/** Longer than anything here may take: a command that isn't done by then hangs. */
export const PATIENCE = 10 * 60_000;

/** `undecided`: the program didn't say how the request ended. It took it and hasn't done it yet, or the error leaves it open. */
export interface Reply { ok: boolean; text: string; undecided?: boolean; revision?: string }
const PENDING = /"(?:code|status)": ?"(?:write_)?pending"/;
/** Whether an error says that nothing was done: it says so, the request itself was wrong, or gbrain closed it without writing. Any other may have written. */
export function refuses(error: string): boolean {
  if (/"side_effects": ?"none"/.test(error)) return true;
  if (/"side_effects": ?"(?:unknown|partial)"/.test(error) || PENDING.test(error)) return false;
  return /"class": ?"caller"|"state": ?"(?:conflict|failed)"/.test(error);
}
/** The program is gone: it answered nothing, and nobody knows what it did. */
export class Died extends Error {}
/** It was gone before the request could leave. */
export class NeverSent extends Died {}

/** A program that has the brain open and serves the one that the agent talks to. */
export interface Host { child: ChildProcess; stop(): Promise<unknown> }

export class Agent {
  private next = 0; private buffer = ''; private dead = false; private errors = '';
  private readonly waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  private constructor(private readonly process: ChildProcess, private readonly host?: Host) {
    process.stdout!.setEncoding('utf8').on('data', (data: string) => {
      this.buffer += data;
      for (let end; (end = this.buffer.indexOf('\n')) >= 0; this.buffer = this.buffer.slice(end + 1)) {
        let message; try { message = JSON.parse(this.buffer.slice(0, end)); } catch { continue; }
        this.waiting.get(message.id)?.resolve(message); this.waiting.delete(message.id);
      }
    });
    process.stderr!.setEncoding('utf8').on('data', (data: string) => { this.errors = (this.errors + data).slice(-100_000); });
    const gone = () => {
      this.dead = true; const last = cut(this.errors, -500);
      for (const { reject } of this.waiting.values()) reject(new Died(`the program ended before it answered: ${last}`)); this.waiting.clear();
    };
    // Its last answer may still be in the pipe when it is gone: `close` comes after that, unless something it started holds the pipe.
    process.once('exit', () => { this.dead = true; setTimeout(gone, 1_000); }).once('close', gone).once('error', gone); process.stdin!.on('error', () => {});
  }
  static async start(command: readonly string[], env: Record<string, string>, cwd: string, host?: Host): Promise<Agent> {
    const agent = new Agent(start(command, env, cwd, 'pipe'), host);
    await agent.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'crash-test', version: '1' } });
    agent.process.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return agent;
  }
  private request(method: string, params: object): Promise<any> {
    if (this.dead) return Promise.reject(new NeverSent('the program is not running'));
    const id = ++this.next;
    const answer = new Promise<any>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.process.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', error => { if (error) reject(new NeverSent(String(error))); });
    });
    const timer = setTimeout(() => {
      this.waiting.get(id)?.reject(new Error(`no answer to ${method} in ${PATIENCE / 60_000} minutes`)); killGroup(this.process.pid!);
    }, PATIENCE);
    return answer.finally(() => clearTimeout(timer));
  }
  /** One tool call. Throws Died when the program says nothing. */
  async call(tool: string, args: object): Promise<Reply> {
    const message = await this.request('tools/call', { name: tool, arguments: args });
    const text = (message.result?.content ?? []).map((part: { text?: string }) => part.text ?? '').join('\n') || JSON.stringify(message.error ?? message.result);
    const ok = !message.error && !message.result?.isError && !PENDING.test(text); return { ok, text, undecided: !ok && !refuses(text) };
  }
  /** Whether the program that has the brain open is gone. */
  get gone(): boolean { const { child } = this.host ?? {}; return child ? child.exitCode !== null || child.signalCode !== null : this.dead; }
  /** kill -9 on the program and everything it started; resolves once it is gone, with whether that is what ended it. */
  async kill(): Promise<boolean> {
    const end = (child: ChildProcess) => new Promise<boolean>(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(false); return; } child.once('exit', (_, signal) => resolve(signal === 'SIGKILL')); killGroup(child.pid!);
    });
    // Both in the same instant, the agent before its host, for the same reason.
    const [self, host] = await Promise.all([this.dead ? false : end(this.process), this.host && end(this.host.child)]); return host ?? self;
  }
  /** Ends as when the person closes their agent. */
  async close(): Promise<void> {
    if (!this.dead) {
      const ended = new Promise<void>(resolve => this.process.once('exit', () => resolve())); this.process.stdin!.end();
      await Promise.race([ended, Bun.sleep(15_000).then(() => this.kill())]);
    }
    if (this.host) await this.host.stop();   // or the one that the agent started when it was gone
  }
}
