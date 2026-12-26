export PATH=/opt/node26/bin:$PATH GCT_PROVIDERS=standin GCT_LIBRARY=$PWD/.work/lib.sqlite3 GCT_MODEL_DIR=$PWD/.work/models UV_SYSTEM_CERTS=1 GCT_REQUIRE_MODEL=1
unset UV_NATIVE_TLS
mkdir -p .work/models; [ -e .work/models/all-MiniLM-L6-v2@1110a243fdf4 ] || cp -r /home/user/fathom/.work/models/all* .work/models/
