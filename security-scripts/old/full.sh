mkdir -p /mnt/f; S=$(stat -c %s libs/v10.sqlite3)
for kb in 0 40 $((S/1024/2)) $((S/1024)) $((S/1024+60)) $((S/1024+200)) $((S/1024+500)) $((S/1024*3)); do
 mount -t tmpfs -o size=$(( (S/1024+3)/4*4 + kb/4*4 + 4 ))k t /mnt/f; cp libs/v10.sqlite3 /mnt/f/lib.sqlite3; a=$(sha256sum < /mnt/f/lib.sqlite3)
 echo "spare ${kb}k: $(PYTHONPATH=$NEW $PY open1.py /mnt/f/lib.sqlite3 | cut -c1-420)"; b=$(sha256sum < /mnt/f/lib.sqlite3); [ "$a" = "$b" ] && echo "   library unchanged; $(ls /mnt/f | tr '\n' ' ')" || echo "   changed; $(ls /mnt/f| tr '\n' ' ')"; umount /mnt/f; done
