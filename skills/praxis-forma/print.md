# Print

Paper sizes are in points: 72 to the inch, so 1 mm is 2.835. Make the frame the finished size, without bleed.

1. Run every background and picture that reaches an edge 3 mm (9 points) past it, at negative `x` or `y` where needed. The frame clips it on screen and the PDF shows it.
2. Keep text and logos at least 3 mm inside the edge; 5 mm is safer.
3. Pictures need 300 dpi at printed size. Text no smaller than 5 pt, and thin light text on dark no smaller than 7 pt.
4. Small black text is `#000000`, which prints in black ink alone.
5. `forma print FILE.forma -o FILE.pdf` adds 3 mm bleed and crop marks, and converts to CMYK for coated paper. Use `--profile uncoated` for uncoated paper, or the printer's `.icc` file. Fix what it says to check.

Bright blues, greens and oranges print duller than on screen. Say so, and suggest a proof for anything important. Ask the printer for their bleed and profile when you can.
