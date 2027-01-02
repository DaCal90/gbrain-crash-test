# Stands in for ssh where there is no second computer: a command runs here, in a home of its own, and -N passes a port on. So whatever runs through it ran on ONE computer.
# As soon as the file SSH_GONE is there, no connection opens any more, and those that are open end.
import os, socket, sys, threading, time
a, opts, L = sys.argv[1:], [], None
while a and a[0].startswith('-'):
    o = a.pop(0)
    if o in ('-o', '-L', '-i', '-F', '-S'):
        v = a.pop(0)
        if o == '-L': L = v
    opts.append(o)
host, cmd = a[0], ' '.join(a[1:])
if host.endswith('.invalid'): sys.exit('ssh: Could not resolve hostname ' + host)
gone = os.environ.get('SSH_GONE') or os.devnull + '/none'
if os.path.exists(gone): print('ssh: connect to host ' + host + ': No route to host', file=sys.stderr); sys.exit(255)
if '-N' not in opts:
    os.environ['HOME'] = os.environ['FAR_HOME']; os.chdir(os.environ['HOME']); os.execvp('sh', ['sh', '-c', cmd])
_, here, _, there = L.split(':')
l = socket.create_server(('127.0.0.1', int(here)), backlog=64)
def go(x, y):
    try:
        while d := x.recv(65536): y.sendall(d)
    except OSError: pass
    for s in (x, y):
        try: s.shutdown(2)
        except OSError: pass
def one(x):
    try: y = socket.create_connection(('127.0.0.1', int(there)))
    except OSError: x.close(); return
    t = threading.Thread(target=go, args=(y, x), daemon=True); t.start(); go(x, y); t.join(); x.close(); y.close()
def until_gone():
    while not os.path.exists(gone): time.sleep(.2)
    os._exit(255)
threading.Thread(target=until_gone, daemon=True).start()
while True: threading.Thread(target=one, args=(l.accept()[0],), daemon=True).start()
