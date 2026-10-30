import Foundation
import Vision
import ImageIO

// Reads one PNG from stdin and writes bounding boxes as JSON; no files or network.
do {
    let image = FileHandle.standardInput.readDataToEndOfFile()
    guard !image.isEmpty && image.count <= 20_000_000 else { exit(2) }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    let supported = try request.supportedRecognitionLanguages()
    request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"].filter { supported.contains($0) }
    request.minimumTextHeight = 0.008
    try VNImageRequestHandler(data: image, orientation: .up).perform([request])
    let lines: [[String: Any]] = (request.results ?? []).compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let box = observation.boundingBox
        return ["text": candidate.string, "confidence": candidate.confidence,
                "x": box.origin.x, "y": box.origin.y, "width": box.width, "height": box.height]
    }
    let output = try JSONSerialization.data(withJSONObject: ["lines": lines])
    FileHandle.standardOutput.write(output)
} catch {
    FileHandle.standardError.write(Data("Local text recognition failed.\n".utf8))
    exit(1)
}
