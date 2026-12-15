#!/bin/bash
# Verify the real rule, then exercise real accounts and a scratch ACL in an
# ephemeral container with no host GPU, udev socket or host account database.
set -euo pipefail
helper=$(realpath "${1:-packages/renderer/bin/tongue-render-access}")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"$helper" --rule >"$tmp/99-tongue-render.rules"
udevadm verify "$tmp/99-tongue-render.rules"
cp -L /lib64/ld-linux-x86-64.so.2 /lib/x86_64-linux-gnu/{libc.so.6,libacl.so.1} /usr/bin/setfacl "$tmp/"
docker run --rm -i --network none -v "$helper:/access:ro" -v "$tmp:/acl:ro" \
  node@sha256:c3de60bf2f9dd0ac6370e6117950ff62d6e339527e7472301c9c78a017978392 bash -eu <<'TEST'
mkdir -p /etc/udev/rules.d
printf '#!/bin/bash\n[[ "$*" == "control --reload-rules" ]]\n' >/usr/bin/udevadm
printf '#!/bin/bash\nexec /acl/ld-linux-x86-64.so.2 --library-path /acl /acl/setfacl "$@"\n' >/usr/bin/setfacl
chmod +x /usr/bin/udevadm /usr/bin/setfacl
reject() { if /access "$@"; then exit 1; fi; }
reject grant root
reject grant --help
/access --dry-run grant node
if getent group tongue-render; then exit 1; fi
groupadd tongue-render
reject grant node
groupdel tongue-render
rule=/etc/udev/rules.d/99-tongue-render.rules
echo unrelated >"$rule"
reject grant node
grep -Fx unrelated "$rule"
rm "$rule"
/access grant node
/access grant node
id -nG node | grep -w tongue-render
cmp "$rule" <(/access --rule)
touch /scratch && chmod 660 /scratch
setfacl -n -m g:tongue-render:rw /scratch
su -s /bin/bash node -c 'echo granted >/scratch'
[[ $(stat -c %a:%G /scratch) == 660:root ]]
/access revoke node
/access revoke node
su -s /bin/bash node -c 'test ! -w /scratch'
TEST
