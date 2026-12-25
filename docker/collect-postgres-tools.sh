#!/bin/sh
# Copies pg_dump, pg_restore and psql, with the libraries they need, into one folder that works in another Debian image of
# the same release. Smaller than installing the client package, and always the same version as the database.
# Usage: collect-postgres-tools.sh <folder with the programs> <target folder>
set -eu

from=$1
to=$2
mkdir -p "$to/bin" "$to/lib"

for program in pg_dump pg_restore psql; do
  cp -L "$from/$program" "$to/bin/"
  # Lines look like: libpq.so.5 => /lib/x86_64-linux-gnu/libpq.so.5 (0x…). The C library itself comes with the image.
  ldd "$from/$program" | awk '$2 == "=>" && $3 ~ /^\// { print $3 }' |
    while read -r library; do
      case ${library##*/} in
        libc.so.* | libm.so.* | libdl.so.* | libpthread.so.* | librt.so.* | libresolv.so.*) ;;
        *) cp -L "$library" "$to/lib/" ;;
      esac
    done
  # The libraries are found only by these programs, not by Node or sharp.
  cat > "$to/$program" <<EOF
#!/bin/sh
LD_LIBRARY_PATH=/opt/postgres/lib exec /opt/postgres/bin/$program "\$@"
EOF
  chmod 755 "$to/$program"
done
