import sys
from reportlab.pdfgen import canvas
c=canvas.Canvas(sys.argv[1]); c.drawString(72,700,"Water moves through clay and feeds springs."); c.showPage(); c.save()
