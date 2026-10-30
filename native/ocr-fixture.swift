import AppKit
let image = NSImage(size: NSSize(width: 1000, height: 600))
image.lockFocus()
NSColor.white.setFill()
NSRect(x: 0, y: 0, width: 1000, height: 600).fill()
let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 36), .foregroundColor: NSColor.black]
("这是本机文字识别测试" as NSString).draw(at: NSPoint(x: 50, y: 490), withAttributes: attrs)
("左栏第一行。" as NSString).draw(at: NSPoint(x: 50, y: 390), withAttributes: attrs)
("左栏第二行。" as NSString).draw(at: NSPoint(x: 50, y: 310), withAttributes: attrs)
("右栏第一行。" as NSString).draw(at: NSPoint(x: 550, y: 390), withAttributes: attrs)
("右栏第二行。" as NSString).draw(at: NSPoint(x: 550, y: 310), withAttributes: attrs)
image.unlockFocus()
let png = NSBitmapImageRep(data: image.tiffRepresentation!)!.representation(using: .png, properties: [:])!
FileHandle.standardOutput.write(png)
