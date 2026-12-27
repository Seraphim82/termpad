// Ícone do TermPad.app: põe a arte quadrada do app do iPad no formato de ícone do Mac.
// O iOS corta os cantos sozinho; o macOS 15 e anteriores mostram a imagem como ela vem.
// Medidas da grade da Apple para 1024 px: forma de 824 px no centro, canto contínuo de 185,4 px e sombra leve.
// Uso: icone <arte.png> <saida.png>
import AppKit
import SwiftUI

func fail(_ text: String) -> Never {
    FileHandle.standardError.write(Data("\(text)\n".utf8))
    exit(1)
}

guard CommandLine.arguments.count == 3 else { fail("Uso: icone <arte.png> <saida.png>") }
guard let art = NSImage(contentsOfFile: CommandLine.arguments[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil),
      let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                          space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
else { fail("Não consegui ler a arte do ícone.") }

let body = CGRect(x: 100, y: 100, width: 824, height: 824)
let shape = RoundedRectangle(cornerRadius: 185.4, style: .continuous).path(in: body).cgPath
ctx.interpolationQuality = .high

ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 20, color: CGColor(gray: 0, alpha: 0.3))
ctx.addPath(shape)
ctx.setFillColor(CGColor(gray: 0, alpha: 1))
ctx.fillPath()
ctx.restoreGState()

ctx.addPath(shape)
ctx.clip()
ctx.draw(art, in: body)

guard let image = ctx.makeImage(),
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]),
      (try? png.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))) != nil
else { fail("Não consegui gravar o ícone.") }
