import os, sys, tempfile, time
from pathlib import Path
from pptx import Presentation
from gct.library import Library, importer, pictures

folder = Path(tempfile.mkdtemp())
deck = Presentation()
for number in range(3):
    deck.slides.add_slide(deck.slide_layouts[5]).shapes.title.text = f"Rivers {number}"
deck.save(str(folder / "rivers.pptx"))
with Library(folder / "try.sqlite3") as library:
    made = library.create_class("Rivers")
    started = time.monotonic()
    done = importer.import_file(library, made.id, folder / "rivers.pptx")
    document = done.document.id
    state = library.picture_state(document)
    process = pictures._drawer._process
    print("state", state, "in", round(time.monotonic() - started, 1), "s; drawn by process", process and process.pid, "not", os.getpid())
    assert state == "drawn" and process is not None
    assert all(library.page_picture(document, page) for page in (1, 2, 3))
