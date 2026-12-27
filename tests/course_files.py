"""Write three small course files: `python tests/course_files.py <folder>`.

`desktop/real-helper.test.ts` imports them through the app's own library helper. Between them they
have what a reply can carry only sometimes: a solved problem, a page with no words, a bracketed
number that is not a citation, speaker notes, a heading that another file names, and
a scan.
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

PAGES = [
    ["The base flow of a river is the part of its flow fed by groundwater."],
    [
        "Problem: The Kell reservoir holds 8 million units and loses 2 percent to silt.",
        "How much storage does the Kell reservoir lose each year?",
        "Step 1: Multiply 8 million by 0.02.",
        "Answer: The Kell reservoir loses 0.16 million units each year.",
    ],
    [
        "As item [2] in the list says, clay above an aquifer slows the recharge.",
        "It also lowers stream discharge.",
    ],
    [],
]
RIVERS = [["Stream discharge", "It is the volume of water that passes one point each second."]]
SLIDE = "The Ostren League was founded by four harbour towns in 1204."
NOTES = "Amberwool traders paid the toll in silver before every winter voyage."


def write(folder: Path) -> None:
    for name, pages in {"notes.pdf": PAGES, "rivers.pdf": RIVERS}.items():
        pdf = canvas.Canvas(str(folder / name), pagesize=(612, 792))
        for lines in pages:
            for at, line in enumerate(lines):
                pdf.drawString(72, 700 - 20 * at, line)
            pdf.showPage()
        if name == "rivers.pdf":
            pdf.drawInlineImage(Image.new("RGB", (300, 400), "gray"), 72, 200)
            pdf.showPage()
        pdf.save()

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
    box.text_frame.text = SLIDE
    slide.notes_slide.notes_text_frame.text = NOTES
    deck.save(str(folder / "slides.pptx"))


if __name__ == "__main__":
    write(Path(sys.argv[1]))
