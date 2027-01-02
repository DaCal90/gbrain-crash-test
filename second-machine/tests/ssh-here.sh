#!/bin/sh
# Opens real ssh from this computer to itself, without an administrator and without touching ~/.ssh. For a machine that stands alone, as GitHub's do.
#   sh ssh-here.sh FOLDER       makes the keys and the two configurations there. After that: SSH="ssh -F FOLDER/config" sh run.sh ~/gbrain here
# It says so and ends with 1 if sshd can't be started. To end it: kill $(cat FOLDER/pid)
mkdir -p "$1" && f=$(cd "$1" && pwd) || exit 2
chmod 700 "$f"; port=${PORT:-2222}; sshd=$(command -v sshd || echo /usr/sbin/sshd)
[ -x "$sshd" ] || { echo "there is no sshd here"; exit 1; }
for k in host user; do [ -e "$f/$k" ] || ssh-keygen -q -t ed25519 -N '' -f "$f/$k" || exit 1; done
printf '%s\n' "Port $port" "ListenAddress 127.0.0.1" "HostKey \"$f/host\"" "PidFile \"$f/pid\"" "AuthorizedKeysFile \"$f/user.pub\"" \
  "StrictModes no" "UsePAM no" "PasswordAuthentication no" "KbdInteractiveAuthentication no" > "$f/sshd_config"
printf '%s\n' "Host here" "  HostName 127.0.0.1" "  Port $port" "  IdentityFile \"$f/user\"" "  IdentitiesOnly yes" "  UserKnownHostsFile \"$f/known\"" \
  "  StrictHostKeyChecking accept-new" "  BatchMode yes" > "$f/config"
"$sshd" -f "$f/sshd_config" -E "$f/sshd.log" || { head -n 5 "$f/sshd.log"; echo "sshd doesn't start"; exit 1; }
n=0; until said=$(ssh -F "$f/config" here uname -sm 2> "$f/ssh.log"); do n=$((n + 1)); [ $n -le 20 ] || { head -n 5 "$f/ssh.log" "$f/sshd.log"; echo "ssh to this computer doesn't open"; exit 1; }; sleep 0.5; done
echo "ssh to this computer opens: $said"
