// DG-324: every page of a PDF, stacked, as one PNG at twice its size. By hand on macOS, for
// scripts/tests/theme-parity-probe.mjs. Run: swift pdf-to-png.swift in.pdf out.png
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let arguments = CommandLine.arguments
guard arguments.count == 3,
  let document = CGPDFDocument(URL(fileURLWithPath: arguments[1]) as CFURL)
else { exit(2) }
let scale: CGFloat = 2
let pages = (1...document.numberOfPages).compactMap { document.page(at: $0) }
let boxes = pages.map { $0.getBoxRect(.mediaBox) }
let width = Int((boxes.map(\.width).max() ?? 0) * scale)
let height = Int(boxes.map(\.height).reduce(0, +) * scale)
guard
  let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
else { exit(3) }
context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
context.fill(CGRect(x: 0, y: 0, width: width, height: height))
context.scaleBy(x: scale, y: scale)
var top = CGFloat(height) / scale
for (page, box) in zip(pages, boxes) {
  top -= box.height
  context.saveGState()
  context.translateBy(x: 0, y: top)
  context.drawPDFPage(page)
  context.restoreGState()
}
guard let image = context.makeImage(),
  let destination = CGImageDestinationCreateWithURL(
    URL(fileURLWithPath: arguments[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)
else { exit(4) }
CGImageDestinationAddImage(destination, image, nil)
exit(CGImageDestinationFinalize(destination) ? 0 : 5)
