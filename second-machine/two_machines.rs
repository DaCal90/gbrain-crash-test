//! One brain on two machines, with real processes that are really killed. Made-up pages only. `run.sh` builds and starts this.
//!
//! `first` runs the cases, and `second` does on the other machine, or in another folder, what it's told. There is one port between them, and the first one
//! always calls. Each call says what it's for: `control`, `line` for the files of the brain, or `alive`, which only says that the first one is still there.
//! Nobody trusts a process that is killed with the list of what it confirmed: whoever started it reads that from it and writes it down, outside the folder
//! of the brain.

#[path = "../tests/common/mod.rs"]
mod common;

use common::{Random, open_source, put_text, quiet};
use gbrain_records::along::{Along, Follower, NOT_WHOLE, ON_TWO};
use gbrain_records::engine::{Engine, Options};
use gbrain_records::rows::{Body, Page};
use gbrain_records::store::Error;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::os::unix::process::{ExitStatusExt, parent_id};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::thread::{JoinHandle, sleep};
use std::time::{Duration, Instant, SystemTime};

fn millis(n: u64) -> Duration {
    Duration::from_millis(n)
}
fn say(s: &str) {
    let mut o = io::stdout().lock();
    writeln!(o, "{}", s.replace('\n', " ")).unwrap();
    o.flush().unwrap();
}

// ---- The brain: each of these is a process of its own, and gets killed.

enum Link {
    /// On the first machine.
    To(String),
    /// On the second one, where the calls come through `second`.
    Door(TcpListener),
}
impl Link {
    fn new(at: &str) -> Self {
        if at != "door" {
            return Self::To(at.into());
        }
        let door = TcpListener::bind("127.0.0.1:0").unwrap();
        say(&format!("door {}", door.local_addr().unwrap().port()));
        Self::Door(door)
    }
    fn next(&self, role: &str) -> TcpStream {
        loop {
            let line = match self {
                Self::Door(d) => d.accept().map(|l| l.0),
                Self::To(at) => TcpStream::connect(at).and_then(|mut l| l.write_all(format!("line {role}\n").as_bytes()).map(|()| l)),
            };
            if let Ok(l) = line {
                l.set_nodelay(true).unwrap();
                // Whoever leads asks all the time, so a line without a word is a dead one.
                l.set_read_timeout(Some(millis(8000))).unwrap();
                return l;
            }
            sleep(millis(20));
        }
    }
}
fn options() -> Options {
    Options { log_bytes: 128 << 10, io: Arc::default(), ..quiet() }
}
/// What is refused for a reason, and not only because the line is gone.
fn is_refusal(e: &str) -> bool {
    ["taken_over", "took_over", "another_folder", "another_brain", "on_two", "not_"].iter().any(|w| e.contains(w))
}
/// Every save has a text of its own, so one that came back with another text is noticed.
fn text(slug: &str, words: usize) -> String {
    format!("{slug} {}", "filler ".repeat(words))
}
/// A new brain with some pages, so that there is something to copy.
fn make(dir: &Path) {
    let e = Engine::with(dir, &options()).unwrap();
    e.commit(&open_source("s"), None).unwrap();
    for n in 0..300 {
        e.commit(&put_text(&format!("before-{n}"), json!({}), &"filler ".repeat(400)), None).unwrap();
    }
}
/// Opens the brain, and three people save one after the other without a pause. It looks for the other one all the time.
fn lead(dir: &Path, link: &Link, run: &str) {
    let e = match Engine::with(dir, &Options { every: Some(millis(10)), on_two: true, ..options() }) {
        Ok(e) => e,
        Err(e) => return say(&format!("no {e}")),
    };
    let refused = AtomicUsize::new(0);
    std::thread::scope(|s| {
        for t in 0..3 {
            let (e, refused) = (&e, &refused);
            s.spawn(move || {
                for n in 0.. {
                    let slug = format!("{run}-{t}-{n}");
                    let text = text(&slug, n * 37 % 500);
                    loop {
                        match e.commit(&put_text(&slug, json!({}), &text), Some(&slug)) {
                            Ok(_) => break,
                            Err(Error::Refused(_)) => {
                                refused.fetch_add(1, SeqCst);
                                sleep(millis(2));
                            }
                            // Only a new start knows more, and `Kept` gives it one.
                            Err(e) => {
                                say(&format!("stopped {e}"));
                                std::process::exit(3)
                            }
                        }
                    }
                    say(&format!("saved {slug} {}", &sum(text.as_bytes())[..16]));
                    sleep(millis(if n < 30 { 0 } else { 12 }));
                }
            });
        }
        s.spawn(|| {
            loop {
                sleep(millis(100));
                let n = refused.swap(0, SeqCst);
                if n > 0 {
                    say(&format!("refused {n}"));
                }
            }
        });
        loop {
            match Along::start(dir, e.store.id(), &e.store.io, link.next("leads"), true, |_| Ok(())) {
                Err(e) if is_refusal(&e.to_string()) => {
                    say(&format!("no {e}"));
                    sleep(millis(50));
                }
                Err(_) => sleep(millis(50)),
                Ok(along) => {
                    if along.until_whole() {
                        say("whole");
                        while along.wait(None).is_ok() {
                            sleep(millis(2));
                        }
                        say("lost");
                    }
                    along.end();
                }
            }
        }
    });
}
fn follow(dir: &Path, link: &Link) {
    let mut f = match Follower::new(dir, Arc::default()) {
        Ok(f) => f,
        Err(e) => return say(&format!("no {e}")),
    };
    loop {
        if let Err(e) = f.follow(link.next("follows"))
            && is_refusal(&e.to_string())
        {
            say(&format!("no {e}"));
        }
        sleep(millis(20));
    }
}
/// Every page of a copy of the folder, with the sum of its text. The first line says whether the folder opens for somebody who knows nothing of a second machine.
fn names(brain: &Path, open: &Path) {
    let copy = || {
        let _ = fs::remove_dir_all(open);
        assert!(Command::new("cp").arg("-a").args([brain, open]).status().unwrap().success());
    };
    copy();
    let alone = Engine::with(open, &options()).map(drop).map_err(|e| e.to_string());
    copy();
    // Only to count.
    let _ = fs::remove_file(open.join(ON_TWO));
    let all = Engine::with(open, &options()).and_then(|e| {
        let now = e.store.snapshot()?;
        let v = now.unchecked();
        v.gather::<Page, Vec<String>>(|all, id, p| {
            let text = v.get::<Body>(id, 0)?.unwrap_or_default().truth;
            all.push(format!("{} {}", p.slug, &sum(text.as_bytes())[..16]));
            Ok(())
        })
    });
    let whole = !all.as_ref().is_err_and(|e| e.to_string().contains("not_whole"));
    println!("{}", if whole { alone.map_or_else(|e| e.replace('\n', " "), |()| "opens".into()) } else { "not_whole".into() });
    match all {
        Ok(all) => all.concat().iter().for_each(|s| println!("{s}")),
        // A folder that was never whole is no brain. Anything else, like a disk without room, says nothing about its saves.
        Err(_) if !whole => {}
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
    let _ = fs::remove_dir_all(open);
}

// ---- Whoever starts those processes, kills them, and writes down what they confirm.

#[derive(Default)]
struct Seen {
    saved: usize,
    refused: usize,
    whole: usize,
    lost: usize,
    starts: usize,
    door: Option<u16>,
    no: String,
}
struct Kept {
    role: String,
    seen: Arc<Mutex<Seen>>,
    child: Arc<Mutex<Option<Child>>>,
    over: Arc<AtomicBool>,
    /// Gives whether SIGKILL ended the last process, and not itself.
    thread: JoinHandle<bool>,
}
impl Kept {
    /// A process that stops by itself is started again, as a service is.
    fn start(program: PathBuf, role: &str, brain: PathBuf, link: String, run: String, list: PathBuf) -> Self {
        let (seen, child, over) = (Arc::<Mutex<Seen>>::default(), Arc::<Mutex<Option<Child>>>::default(), Arc::new(AtomicBool::new(false)));
        let (s, c, o, r) = (seen.clone(), child.clone(), over.clone(), role.to_owned());
        let thread = std::thread::spawn(move || {
            let unread = list.with_extension("unread");
            let mut list = File::options().create(true).append(true).open(list).unwrap();
            let (mut n, mut was_killed) = (0, false);
            loop {
                let mut here = c.lock().unwrap();
                if o.load(SeqCst) {
                    return was_killed;
                }
                let mut p = Command::new(&program);
                p.arg(&r).arg(&brain).args([&link, &format!("{run}-{n}")]);
                let mut p = p.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
                let (mut out, _in) = (BufReader::new(p.stdout.take().unwrap()), p.stdin.take());
                *here = Some(p);
                drop(here);
                s.lock().unwrap().starts += 1;
                loop {
                    let mut l = Vec::new();
                    let is = out.read_until(b'\n', &mut l);
                    // Also what it said right before it was killed. Half a line is nothing that anybody was told.
                    if is.is_ok() && l.pop() != Some(b'\n') {
                        break;
                    }
                    // One that can't be read could be a save that somebody was told is safe. So this list isn't whole, and `take` says it.
                    let Some(l) = is.ok().and_then(|_| String::from_utf8(l).ok()) else {
                        File::create(&unread).unwrap();
                        break;
                    };
                    let (what, rest) = l.trim_end().split_once(' ').unwrap_or((l.trim_end(), ""));
                    let mut s = s.lock().unwrap();
                    match what {
                        "saved" => {
                            writeln!(list, "{rest}").unwrap();
                            s.saved += 1;
                        }
                        "refused" => s.refused += rest.parse::<usize>().unwrap(),
                        "whole" => s.whole += 1,
                        "lost" => s.lost += 1,
                        "door" => s.door = rest.parse().ok(),
                        "no" => s.no = rest.into(),
                        _ => {}
                    }
                }
                s.lock().unwrap().door = None;
                let p = c.lock().unwrap().take();
                if let Some(mut p) = p {
                    let _ = p.kill();
                    was_killed = p.wait().is_ok_and(|s| s.signal() == Some(9));
                }
                n += 1;
                sleep(millis(50));
            }
        });
        Self { role: role.into(), seen, child, over, thread }
    }
    /// SIGKILL. Gives whether it was alive, and ended by that.
    fn kill(self) -> bool {
        let mut p = self.child.lock().unwrap();
        self.over.store(true, SeqCst);
        let is = p.as_mut().is_some_and(|p| matches!(p.try_wait(), Ok(None)) && p.kill().is_ok());
        drop(p);
        self.thread.join().unwrap() && is
    }
}
/// What each of the two machines does. All of it stays in `dir`.
struct Half {
    dir: PathBuf,
    side: &'static str,
    link: String,
    up: Arc<Mutex<Option<Kept>>>,
    gate: Arc<Gate>,
    runs: usize,
    killed: AtomicUsize,
    /// How many of them were killed before this round.
    before: usize,
    rounds: usize,
    began: String,
    started: Instant,
}
/// How often this kernel has gone from one task to another since its start, and how many it has started. Containers on one computer read the same counters,
/// even if each of them was given a start ID of its own. Zero means that there are none to read, as on a Mac.
fn counters() -> [u64; 2] {
    let all = fs::read_to_string("/proc/stat").unwrap_or_default();
    ["ctxt ", "processes "].map(|w| all.lines().find_map(|l| l.strip_prefix(w)?.trim().parse().ok()).unwrap_or(0))
}
fn sum(of: &[u8]) -> String {
    Sha256::digest(of).iter().map(|b| format!("{b:02x}")).collect()
}
#[derive(Default)]
struct Gate {
    cut: AtomicBool,
    open: Mutex<Vec<TcpStream>>,
}
impl Half {
    fn new(dir: &Path, side: &'static str, link: &str) -> Self {
        for d in ["lists", "has", "brains"] {
            fs::create_dir_all(dir.join(d)).unwrap();
        }
        Self { dir: dir.canonicalize().unwrap(), side, link: link.into(), up: Arc::default(), gate: Arc::default(), runs: 0, killed: 0.into(), before: 0, rounds: 0, began: clock(), started: Instant::now() }
    }
    fn brain(&self, key: &str) -> PathBuf {
        self.dir.join("brains").join(format!("{key}-{}", self.side))
    }
    fn file(&self, of: &str, key: &str) -> PathBuf {
        self.dir.join(of).join(format!("{key}-{}.txt", self.side))
    }
    fn program(key: &str) -> PathBuf {
        std::env::current_exe().unwrap().with_file_name(if key.starts_with("without_") { "without" } else { "with" })
    }
    /// Gives whether something was alive.
    fn kills(&self) -> bool {
        let up = self.up.lock().unwrap().take();
        let was = up.is_some_and(Kept::kill);
        self.killed.fetch_add(usize::from(was), SeqCst);
        was
    }
    fn about(&self) -> Value {
        let read = |f: &str| fs::read_to_string(f).unwrap_or_default().trim().to_owned();
        let says = |c: &str, args: &[&str]| Command::new(c).args(args).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned());
        let kind = says("stat", &["-f", "-c", "%T", self.dir.to_str().unwrap_or_default()]);
        let boot = Some(read("/proc/sys/kernel/random/boot_id")).filter(|b| !b.is_empty()).or_else(|| says("sysctl", &["-n", "kern.bootsessionuuid"]).ok()).unwrap_or_default();
        let system = says("uname", &["-srm"]).unwrap_or_default();
        let is_virtual = says("systemd-detect-virt", &["--vm"]).or_else(|_| says("sysctl", &["-n", "kern.hv_vmm_present"])).unwrap_or_default();
        // The commit and the patches that both programs were built from.
        let source = fs::read(std::env::current_exe().unwrap().with_file_name("source.txt")).unwrap_or_default();
        let program = |n: &str| fs::read(std::env::current_exe().unwrap().with_file_name(n)).map(|b| sum(&b)).unwrap_or_default();
        json!({
            "machine": self.side,
            // Another one on each machine, and after each start of it.
            "boot": sum(boot.as_bytes())[..16],
            "system": system, "virtual": match &*is_virtual { "0" => "none", "1" => "yes", other => other }, "disk": kind.unwrap_or_default(), "source": sum(&source), "with": program("with"), "without": program("without"),
        })
    }
    /// A file of its own as evidence, with its checksum.
    fn seals(&self, name: &str) {
        let line = format!("{}  {name}\n", sum(&fs::read(self.dir.join(name)).unwrap()));
        File::options().create(true).append(true).open(self.dir.join("evidence.sha256")).unwrap().write_all(line.as_bytes()).unwrap();
    }
    fn does(&mut self, what: &Value) -> Value {
        // It names files here, and comes over the line.
        let key = what["key"].as_str().filter(|k| k.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_".contains(&b))).unwrap_or_default();
        let brain = self.brain(key);
        match what["do"].as_str().unwrap() {
            "about" => self.about(),
            "counters" => json!(counters()),
            "make" => json!(Command::new(Self::program(key)).arg("make").arg(&brain).status().unwrap().success()),
            "start" => {
                self.kills();
                self.runs += 1;
                let run = format!("{key}-{}{}", &self.side[..1], self.runs);
                let k = Kept::start(Self::program(key), what["role"].as_str().unwrap(), brain.clone(), self.link.clone(), run, self.file("lists", key));
                *self.up.lock().unwrap() = Some(k);
                let Some(after) = what["kill_after_us"].as_u64() else { return json!(true) };
                // While it catches up. What tells is another thing with the rules than without them.
                let copies = || brain.join("catches-up").exists() || brain.join(NOT_WHOLE).exists();
                let end = Instant::now() + millis(5000);
                while !copies() && Instant::now() < end {
                    sleep(Duration::from_micros(100));
                }
                sleep(Duration::from_micros(after));
                let was = self.kills();
                json!(was && copies())
            }
            "kill" => json!(self.kills()),
            "seen" => {
                let up = self.up.lock().unwrap();
                let Some(k) = up.as_ref() else { return json!({}) };
                let s = k.seen.lock().unwrap();
                json!({"saved": s.saved, "refused": s.refused, "whole": s.whole, "lost": s.lost, "starts": s.starts, "no": s.no})
            }
            "cut" => {
                let cut = what["cut"].as_bool().unwrap();
                let mut open = self.gate.open.lock().unwrap();
                self.gate.cut.store(cut, SeqCst);
                let was = open.len();
                if cut {
                    open.drain(..).for_each(|l| drop(l.shutdown(Shutdown::Both)));
                }
                json!(was > 0)
            }
            "delete" => {
                let was = self.kills();
                json!(fs::remove_dir_all(&brain).is_ok() && was)
            }
            "names" => {
                let has = self.file("has", key);
                match brain.try_exists() {
                    Ok(true) => {}
                    Ok(false) => {
                        fs::write(has.with_extension("gone"), "").unwrap();
                        return json!("gone");
                    }
                    Err(e) => {
                        fs::write(has.with_extension("unread"), e.to_string()).unwrap();
                        return json!("unread");
                    }
                }
                let out = Command::new(Self::program(key)).arg("names").args([&brain, &self.dir.join("open")]).output().unwrap();
                let text = String::from_utf8(out.stdout).unwrap();
                let (opens, all) = text.split_once('\n').unwrap_or_default();
                if !out.status.success() || !["opens", "on_two_machines", "not_whole"].iter().any(|w| opens.starts_with(w)) {
                    // No file says that nobody knows, and an empty one would say that the saves are lost.
                    fs::write(has.with_extension("unread"), [opens.as_bytes(), &out.stderr].concat()).unwrap();
                    return json!("unread");
                }
                fs::write(&has, all).unwrap();
                if opens.starts_with("not_whole") {
                    // It never was a whole brain, and doesn't open. So it can't say that a save is missing.
                    fs::write(has.with_extension("incomplete"), "").unwrap();
                }
                json!(opens)
            }
            // What there is as evidence of this round, with its checksums.
            "take" => {
                self.rounds += 1;
                let all = self.killed.load(SeqCst);
                let killed = all - std::mem::replace(&mut self.before, all);
                let (mut files, mut sums, mut can_read) = (Vec::new(), String::new(), true);
                for at in [self.file("lists", key), self.file("has", key), self.file("has", key).with_extension("gone"), self.file("has", key).with_extension("incomplete")] {
                    let name = at.strip_prefix(&self.dir).unwrap().to_str().unwrap().to_owned();
                    let unread = at.starts_with(self.dir.join("lists")) && !matches!(at.with_extension("unread").try_exists(), Ok(false));
                    match fs::read_to_string(&at) {
                        Ok(text) if !unread => {
                            sums += &format!("{}  {name}\n", sum(text.as_bytes()));
                            files.push(json!([name, text]));
                        }
                        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                        // It's there, and nobody can read it. This checksum is never right, so count.sh names the file and doesn't count the round.
                        _ => {
                            sums += &format!("{}  {name}\n", "0".repeat(64));
                            can_read = false;
                        }
                    }
                }
                File::options().create(true).append(true).open(self.dir.join("evidence.sha256")).unwrap().write_all(sums.as_bytes()).unwrap();
                json!({"files": files, "sums": sums, "killed": killed, "can_read": can_read})
            }
            "receipt" => {
                let mut all = self.about();
                let evidence = fs::read(self.dir.join("evidence.sha256")).unwrap_or_default();
                all["began"] = json!(self.began);
                all["ended"] = json!(clock());
                // What was asked for, and what there is.
                all["asked"] = what["asked"].clone();
                all["through"] = what["through"].clone();
                all["rounds"] = json!(self.rounds);
                all["minutes"] = json!(format!("{:.1}", self.started.elapsed().as_secs_f64() / 60.0));
                all["killed"] = json!(self.killed.load(SeqCst));
                all["evidence"] = json!(sum(&evidence));
                fs::write(self.dir.join("receipt.json"), format!("{all:#}\n")).unwrap();
                all
            }
            "forget" => {
                // What is right isn't kept: these are many folders.
                json!(fs::remove_dir_all(&brain).is_ok())
            }
            other => panic!("{other}?"),
        }
    }
}

// ---- The second machine.

fn header(from: &mut TcpStream) -> io::Result<String> {
    let (mut all, mut b) = (Vec::new(), [0]);
    while all.len() < 30 {
        from.read_exact(&mut b)?;
        if b[0] == b'\n' {
            break;
        }
        all.push(b[0]);
    }
    String::from_utf8(all).map_err(io::Error::other)
}
fn passes(mut line: TcpStream, role: &str, up: &Mutex<Option<Kept>>, gate: &Gate) -> io::Result<()> {
    // Two that both lead have nothing to tell each other.
    let to = up.lock().unwrap().as_ref().filter(|k| k.role != if role == "leads" { "lead" } else { "follow" }).and_then(|k| k.seen.lock().unwrap().door);
    let Some(port) = to else { return Ok(()) };
    let mut there = TcpStream::connect(("127.0.0.1", port))?;
    there.set_nodelay(true)?;
    line.set_read_timeout(None)?;
    let (mut a, mut b) = (line.try_clone()?, there.try_clone()?);
    let mut open = gate.open.lock().unwrap();
    if gate.cut.load(SeqCst) {
        let _ = there.shutdown(Shutdown::Both);
        return Ok(());
    }
    open.extend([line.try_clone()?, there.try_clone()?]);
    drop(open);
    let back = std::thread::spawn(move || {
        let _ = io::copy(&mut b, &mut a);
        let _ = (a.shutdown(Shutdown::Both), b.shutdown(Shutdown::Both));
    });
    let _ = io::copy(&mut line, &mut there);
    let _ = (line.shutdown(Shutdown::Both), there.shutdown(Shutdown::Both));
    let _ = back.join();
    gate.open.lock().unwrap().retain(|l| l.peer_addr().is_ok());
    Ok(())
}
/// It isn't bound to the connection that started it, so that one that breaks for a moment ends nothing. But without a sign of the first machine it ends by
/// itself: after this many seconds, which is longer than the first one tries to come back. Only who starts it by hand gives it more until the first word.
const SILENCE: u64 = 90;
fn second(dir: &Path, at: &str, first_word: u64) {
    let half = Half::new(dir, "second", "door");
    let (up, gate) = (half.up.clone(), half.gate.clone());
    // A question that comes twice, because the connection broke before the answer was there, is done once.
    let half = Arc::new(Mutex::new((half, 0, Value::Null)));
    let heard = Arc::new(Mutex::new((Instant::now(), first_word)));
    let door = TcpListener::bind(at).unwrap_or_else(|e| panic!("{at}: {e}"));
    let at = door.local_addr().unwrap().to_string();
    fs::write(dir.join("address.new"), &at).and_then(|()| fs::rename(dir.join("address.new"), dir.join("address"))).unwrap();
    eprintln!("{} waits at {at}", clock());
    let h = heard.clone();
    let u = up.clone();
    std::thread::spawn(move || {
        loop {
            sleep(millis(1000));
            let (last, most) = *h.lock().unwrap();
            if last.elapsed() > Duration::from_secs(most) {
                eprintln!("{} nothing heard for {most} seconds, so this is the end", clock());
                if let Some(k) = u.lock().unwrap().take() {
                    let _ = k.kill();
                }
                std::process::exit(2);
            }
        }
    });
    for line in door.incoming().flatten() {
        let (up, gate, half, heard) = (up.clone(), gate.clone(), half.clone(), heard.clone());
        std::thread::spawn(move || -> io::Result<()> {
            let mut line = line;
            line.set_nodelay(true)?;
            line.set_read_timeout(Some(millis(10_000)))?;
            let what = header(&mut line)?;
            if let Some(role) = what.strip_prefix("line ") {
                let keep = line.try_clone()?;
                let done = passes(line, role, &up, &gate);
                let _ = keep.shutdown(Shutdown::Both);
                return done;
            }
            if what == "alive" {
                while line.read(&mut [0; 16])? > 0 {
                    *heard.lock().unwrap() = (Instant::now(), SILENCE);
                }
                return Ok(());
            }
            line.set_read_timeout(None)?;
            let (mut to, from) = (line.try_clone()?, BufReader::new(line));
            for l in from.lines() {
                let ask: Value = serde_json::from_str(&l?)?;
                *heard.lock().unwrap() = (Instant::now(), SILENCE);
                let mut h = half.lock().unwrap();
                if ask["do"] == "say" {
                    eprintln!("{}", ask["text"].as_str().unwrap_or_default());
                }
                if h.1 != ask["n"] {
                    let said = if ["say", "bye"].iter().any(|w| ask["do"] == *w) { json!(true) } else { h.0.does(&ask) };
                    (h.1, h.2) = (ask["n"].as_u64().unwrap(), said);
                }
                writeln!(to, "{}", h.2)?;
                if ask["do"] == "bye" {
                    h.0.kills();
                    eprintln!("{} done", clock());
                    std::process::exit(0);
                }
            }
            Ok(())
        });
    }
}

// ---- The first machine, which runs the cases.

fn clock() -> String {
    let s = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs();
    format!("{:02}:{:02}:{:02} UTC", s / 3600 % 24, s / 60 % 60, s % 60)
}
struct Far {
    at: String,
    line: Option<(TcpStream, BufReader<TcpStream>)>,
    n: u64,
    patience: Duration,
}
impl Far {
    fn once(&mut self, what: &str) -> io::Result<Value> {
        if self.line.is_none() {
            let mut to = TcpStream::connect(&self.at)?;
            to.set_nodelay(true)?;
            to.set_read_timeout(Some(Duration::from_secs(40)))?;
            to.write_all(b"control\n")?;
            self.line = Some((to.try_clone()?, BufReader::new(to)));
        }
        let (to, from) = self.line.as_mut().unwrap();
        writeln!(to, "{what}")?;
        let mut said = String::new();
        from.read_line(&mut said)?;
        serde_json::from_str(&said).map_err(io::Error::other)
    }
    /// The connection may break at any time, and is made again.
    fn does(&mut self, mut what: Value) -> Value {
        self.n += 1;
        what["n"] = json!(self.n);
        let (what, began) = (what.to_string(), Instant::now());
        loop {
            match self.once(&what) {
                Ok(said) => {
                    self.patience = Duration::from_secs(60);
                    return said;
                }
                Err(e) => {
                    self.line = None;
                    if began.elapsed() > self.patience {
                        eprintln!("{} the second machine doesn't answer: {e}", clock());
                        std::process::exit(4);
                    }
                    sleep(millis(200));
                }
            }
        }
    }
}
struct Cases {
    me: Half,
    far: Far,
    r: Random,
    key: String,
    /// What should have gone wrong in this round and didn't. Then its saves show nothing.
    didnt: Vec<String>,
    /// Why the two don't have the same brain again at the end.
    apart: Vec<String>,
}
const ME: bool = true;
const FAR: bool = false;
const CASES: [&str; 5] = ["first-dies", "second-dies-catching-up", "connection-cut", "connection-cut-and-takeover", "folder-gone"];
impl Cases {
    fn on(&mut self, me: bool, what: Value) -> Value {
        let mut what = what;
        what["key"] = json!(self.key);
        if me { self.me.does(&what) } else { self.far.does(what) }
    }
    fn start(&mut self, me: bool, role: &str) {
        self.on(me, json!({"do": "start", "role": role}));
    }
    fn must(&mut self, is: bool, or: &str) {
        if !is {
            self.didnt.push(or.into());
        }
    }
    fn kill(&mut self, me: bool) -> bool {
        self.on(me, json!({"do": "kill"})) == json!(true)
    }
    /// As when the power of both fails.
    fn kill_both(&mut self) {
        let were = [self.kill(ME), self.kill(FAR)];
        self.must(were == [true, true], "not both were alive when both were killed");
    }
    fn cut(&mut self, cut: bool) -> bool {
        self.on(FAR, json!({"do": "cut", "cut": cut})) == json!(true)
    }
    fn seen(&mut self, me: bool, what: &str) -> u64 {
        self.on(me, json!({"do": "seen"}))[what].as_u64().unwrap_or(0)
    }
    /// How many saves it was asked for, confirmed or not.
    fn asked(&mut self, me: bool) -> u64 {
        self.seen(me, "saved") + self.seen(me, "refused")
    }
    fn until(&mut self, me: bool, what: &str, more_than: u64, seconds: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(seconds);
        while Instant::now() < end {
            if self.seen(me, what) > more_than {
                return true;
            }
            sleep(millis(10));
        }
        false
    }
    /// Until whoever leads says that the other one has everything.
    fn come_together(&mut self, leads: bool, more_than: u64) {
        if !self.until(leads, "whole", more_than, 30) {
            let why = [ME, FAR].map(|m| self.on(m, json!({"do": "seen"}))["no"].as_str().unwrap_or_default().split(':').next().unwrap().to_owned());
            self.apart.push(format!("they didn't come together again {}", why.join(" ")).trim().into());
        }
    }
    fn a_while(&mut self, least: u64, most: usize) {
        let n = self.r.below(most) as u64;
        sleep(millis(least + n));
    }
    /// Both have the brain, and people save on the first one.
    fn at_work(&mut self) -> bool {
        self.cut(false);
        self.on(ME, json!({"do": "make"}));
        self.start(ME, "lead");
        self.start(FAR, "follow");
        let is = self.until(ME, "whole", 0, 30) && self.until(ME, "saved", 60, 20);
        self.must(is, "the second machine never had the brain");
        self.a_while(0, 400);
        is
    }
    fn takes_over(&mut self) -> bool {
        self.start(FAR, "lead");
        self.until(FAR, "saved", 0, 8)
    }
    /// Somebody tells both who leads now, and they come together.
    fn second_leads(&mut self) {
        if self.takes_over() {
            self.start(ME, "follow");
            self.come_together(FAR, 0);
            self.a_while(0, 300);
        } else {
            let why = self.on(FAR, json!({"do": "seen"}))["no"].as_str().unwrap_or_default().split(':').next().unwrap().to_owned();
            self.apart.push(format!("the second machine couldn't go on {why}").trim().into());
        }
        self.kill(FAR);
        self.kill(ME);
    }
    /// Gives how many saves the first one confirmed when it was cut off, or the other one had taken over.
    fn runs(&mut self, case: &str, round: usize) -> u64 {
        if !self.at_work() {
            self.kill(ME);
            self.kill(FAR);
            return 0;
        }
        match case {
            "first-dies" => {
                let was = self.kill(ME);
                self.must(was, "the first machine was dead before it was killed");
                let does = self.takes_over();
                self.must(does, "the second machine didn't take over");
                self.a_while(0, 400);
                // It's started again as it always was, and the other one goes on.
                self.start(ME, "lead");
                self.a_while(700, 800);
                let asked = self.asked(ME);
                self.must(asked > 0, "nobody asked the first machine for a save when it was back");
                let mut alone = self.seen(ME, "saved");
                // Then the power of both fails, and both start as they always did.
                self.kill_both();
                self.start(ME, "lead");
                self.start(FAR, "follow");
                self.a_while(0, 2500);
                alone += self.seen(ME, "saved");
                self.kill_both();
                self.second_leads();
                alone
            }
            "second-dies-catching-up" => {
                self.kill_both();
                self.start(ME, "lead");
                let mut in_it = false;
                for _ in 0..8 {
                    let after = self.r.below(30_000);
                    in_it = self.on(FAR, json!({"do": "start", "role": "follow", "kill_after_us": after})) == json!(true);
                    if in_it {
                        break;
                    }
                }
                self.must(in_it, "the second machine was never killed in the middle of catching up");
                self.a_while(0, 400);
                if round % 2 == 1 {
                    // And now the first one's folder is gone for good.
                    let is = self.on(ME, json!({"do": "delete"})) == json!(true);
                    self.must(is, "the first machine wasn't killed, or its folder wasn't deleted");
                    self.second_leads();
                } else {
                    let whole = self.seen(ME, "whole");
                    self.start(FAR, "follow");
                    self.come_together(ME, whole);
                    self.a_while(0, 300);
                    self.kill(ME);
                    self.kill(FAR);
                }
                0
            }
            "connection-cut" => {
                let was = self.cut(true);
                self.must(was, "there was no connection to cut");
                // What was on its way is through by then.
                sleep(millis(300));
                let (before, asked, whole) = (self.seen(ME, "saved"), self.asked(ME), self.seen(ME, "whole"));
                self.a_while(1500, 1500);
                let (alone, more) = (self.seen(ME, "saved") - before, self.asked(ME) > asked);
                self.must(more, "nobody asked for a save while the connection was cut");
                if round % 2 == 1 {
                    // It doesn't come back in this round: what was acknowledged has to be on both already.
                    self.kill_both();
                    self.cut(false);
                } else {
                    self.cut(false);
                    self.come_together(ME, whole);
                    self.a_while(100, 300);
                    self.kill_both();
                }
                alone
            }
            "connection-cut-and-takeover" => {
                let was = self.cut(true);
                self.must(was, "there was no connection to cut");
                let does = self.takes_over();
                self.must(does, "the second machine didn't take over");
                // Both are in use now, and both believe that they lead.
                let (before, asked) = (self.seen(ME, "saved"), self.asked(ME));
                self.a_while(1000, 1000);
                let (alone, more) = (self.seen(ME, "saved") - before, self.asked(ME) > asked);
                self.must(more, "nobody asked the first machine for a save while it was cut off");
                self.cut(false);
                self.a_while(0, 300);
                self.start(ME, "follow");
                self.come_together(FAR, 0);
                self.a_while(0, 300);
                self.kill(FAR);
                self.kill(ME);
                alone
            }
            "folder-gone" => {
                self.kill_both();
                self.start(ME, "lead");
                self.start(FAR, "follow");
                let mut alone = 0;
                if round % 2 == 1 {
                    // A computer that breaks takes its connection along, and for a moment the people on it go on saving.
                    self.come_together(ME, 0);
                    let was = self.cut(true);
                    self.must(was, "there was no connection to cut");
                    sleep(millis(300));
                    let (before, asked) = (self.seen(ME, "saved"), self.asked(ME));
                    self.a_while(300, 600);
                    alone = self.seen(ME, "saved") - before;
                    let more = self.asked(ME) > asked;
                    self.must(more, "nobody asked for a save while the connection was cut");
                } else {
                    self.a_while(0, 600);
                }
                let is = self.on(ME, json!({"do": "delete"})) == json!(true);
                self.must(is, "the first machine wasn't killed, or its folder wasn't deleted");
                self.cut(false);
                self.second_leads();
                alone
            }
            _ => unreachable!(),
        }
    }
    fn round(&mut self, rules: &str, case: &str, round: usize, rounds: &mut File) {
        (self.key, self.didnt, self.apart) = (format!("{rules}_{case}_{round:02}"), Vec::new(), Vec::new());
        let began = Instant::now();
        let alone = self.runs(case, round);
        for m in [ME, FAR] {
            self.on(m, json!({"do": "names"}));
        }
        let here = self.on(ME, json!({"do": "take"}));
        let there = self.on(FAR, json!({"do": "take"}));
        for f in there["files"].as_array().unwrap() {
            fs::write(self.me.dir.join(f[0].as_str().unwrap()), f[1].as_str().unwrap()).unwrap();
        }
        let sums = self.me.dir.join("second/evidence.sha256");
        File::options().create(true).append(true).open(sums).unwrap().write_all(there["sums"].as_str().unwrap().as_bytes()).unwrap();
        let read = |of: &str, side: &str| fs::read_to_string(self.me.dir.join(of).join(format!("{}-{side}.txt", self.key)));
        let lists = ["first", "second"].map(|s| read("lists", s));
        let can_read = here["can_read"] == json!(true) && there["can_read"] == json!(true) && lists.iter().all(Result::is_ok);
        let all: Vec<String> = lists.map(Result::unwrap_or_default).concat().lines().map(Into::into).collect();
        let has: Vec<std::collections::BTreeSet<String>> = ["first", "second"].map(|s| read("has", s).unwrap_or_default().lines().map(Into::into).collect()).into();
        let lacks = all.iter().filter(|s| !has.iter().all(|h| h.contains(*s))).count();
        // Only for whoever watches. What counts is counted again from the files.
        let or = |all: &[String]| if all.is_empty() { "yes".into() } else { all.join(", ") };
        let (fault, together) = (or(&self.didnt), or(&self.apart));
        // The third word is there when something was taken out on purpose.
        let source = fs::read_to_string(std::env::current_exe().unwrap().with_file_name("source.txt")).unwrap_or_default();
        let with = source.split_whitespace().nth(2).map_or("with the rules".into(), |w| w.replace('-', " "));
        let rules = if rules == "with" { with } else { "the control, which has to lose some".into() };
        let mut text = format!("{} {rules}, {case}, round {round}: {} saves acknowledged, {lacks} of them not on both, {:.0} s", clock(), all.len(), began.elapsed().as_secs_f64());
        for why in self.didnt.iter().chain(&self.apart) {
            text += &format!(". {why}");
        }
        if !can_read {
            text += ". Some of its evidence can't be read";
        }
        eprintln!("{text}");
        self.far.does(json!({"do": "say", "text": text}));
        writeln!(rounds, "{}\t{alone}\t{fault}\t{together}\t{}\t{}", self.key, here["killed"], there["killed"]).unwrap();
        if lacks == 0 && can_read {
            self.on(ME, json!({"do": "forget"}));
            self.on(FAR, json!({"do": "forget"}));
        }
    }
}
/// Says all the time that this one is still there. Through a connection of its own, which is made again when it breaks.
fn is_alive(at: String) {
    std::thread::spawn(move || {
        loop {
            if let Ok(mut to) = TcpStream::connect(&at)
                && to.write_all(b"alive\n").is_ok()
            {
                while to.write_all(b".").is_ok() {
                    sleep(millis(1000));
                }
            }
            sleep(millis(1000));
        }
    });
}
fn first(dir: &Path, at: &str, rest: &[String]) {
    // Gone with `run.sh`, also when that was killed and couldn't say it.
    let parent = parent_id();
    std::thread::spawn(move || {
        while parent_id() == parent {
            sleep(millis(1000));
        }
        std::process::exit(5);
    });
    let get = |name: &str, n: usize| rest.iter().find_map(|a| a.strip_prefix(&format!("{name}=")).map(|v| v.parse().unwrap())).unwrap_or(n);
    let (rounds, minutes, seed) = (get("rounds", 3), get("minutes", 30), get("seed", 1));
    let through = rest.iter().find_map(|a| a.strip_prefix("through=")).unwrap_or_default();
    let far = Far { at: at.into(), line: None, n: u64::from(std::process::id()) << 32, patience: Duration::from_secs(300) };
    let mut c = Cases { me: Half::new(dir, "first", at), far, r: Random::new(seed as u64), key: String::new(), didnt: Vec::new(), apart: Vec::new() };
    fs::create_dir_all(dir.join("second")).unwrap();
    eprintln!("{} looks for the second machine at {at}", clock());
    c.on(FAR, json!({"do": "about"}));
    is_alive(at.into());
    // Is it one kernel? Then what the other one reads always lies between what is read here right before and right after. A single time that it doesn't is the
    // proof of two.
    let mut all = String::new();
    for _ in 0..20 {
        let (before, there, after) = (counters(), c.on(FAR, json!({"do": "counters"})), counters());
        all += &format!("{}\t{}\t{}\t{}\t{}\t{}\n", before[0], before[1], there[0], there[1], after[0], after[1]);
    }
    fs::write(dir.join("kernels.tsv"), all).unwrap();
    c.me.seals("kernels.tsv");
    let mut file = File::create(dir.join("rounds.tsv")).unwrap();
    let (began, mut is_late) = (Instant::now(), false);
    'all: for round in 1..=rounds {
        // Without the rules one round of each is enough to see that this test notices a loss.
        for rules in ["with", "without"].iter().take(if round == 1 { 2 } else { 1 }) {
            for case in CASES {
                if began.elapsed() > Duration::from_secs(minutes as u64 * 60) {
                    is_late = true;
                    break 'all;
                }
                c.round(rules, case, round, &mut file);
            }
        }
    }
    c.me.seals("rounds.tsv");
    let ask = json!({"do": "receipt", "asked": rounds, "through": through});
    c.on(ME, ask.clone());
    let there = c.on(FAR, ask);
    fs::write(dir.join("second/receipt.json"), format!("{there:#}\n")).unwrap();
    c.far.does(json!({"do": "bye"}));
    fs::write(dir.join("finished"), if is_late { format!("the {minutes} minutes were over") } else { String::new() }).unwrap();
    eprintln!("{} done in {:.1} minutes", clock(), began.elapsed().as_secs_f64() / 60.0);
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let dir = Path::new(&a[1]);
    if ["lead", "follow"].contains(&&*a[0]) {
        // Gone with whoever started it.
        std::thread::spawn(|| {
            let _ = io::stdin().read_to_end(&mut Vec::new());
            std::process::exit(9);
        });
    }
    match &*a[0] {
        "make" => make(dir),
        "lead" => lead(dir, &Link::new(&a[2]), &a[3]),
        "follow" => follow(dir, &Link::new(&a[2])),
        "names" => names(dir, Path::new(&a[2])),
        "second" => second(dir, &a[2], a.get(3).map_or(SILENCE, |s| s.parse().unwrap())),
        "first" => first(dir, &a[2], &a[3..]),
        // A port that nobody uses, for the connection to the other machine.
        "free" => println!("{}", TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap()),
        other => panic!("{other}?"),
    }
}
