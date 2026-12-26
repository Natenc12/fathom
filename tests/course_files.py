"""Write two small course files: `python tests/course_files.py <folder>`.

`desktop/real-helper.test.ts` imports them through the app's own library helper. Between them they
have what a reply can carry only sometimes: a solved problem, a page with no words, a bracketed
number that is not a citation, and speaker notes.
"""

from __future__ import annotations

import sys
from pathlib import Path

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
    ["As item [2] in the list says, clay above an aquifer slows the recharge."],
    [],
]
SLIDE = "The Ostren League was founded by four harbour towns in 1204."
NOTES = "Amberwool traders paid the toll in silver before every winter voyage."


def write(folder: Path) -> None:
    pdf = canvas.Canvas(str(folder / "notes.pdf"), pagesize=(612, 792))
    for lines in PAGES:
        for at, line in enumerate(lines):
            pdf.drawString(72, 700 - 20 * at, line)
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
