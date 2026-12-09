import Foundation
for path in CommandLine.arguments.dropFirst() {
    let url = URL(fileURLWithPath: path)
    let data = try Data(contentsOf: url)
    let report = try JSONDecoder().decode(BenchmarkReport.self, from: data)
    precondition(report.detector == "MediaPipe")
    precondition(report.frames.allSatisfy { $0.faceCount == nil && $0.faceObservations == nil })
    let encoded = try JSONEncoder().encode(report)
    guard let before = try JSONSerialization.jsonObject(with: data) as? NSDictionary, let after = try JSONSerialization.jsonObject(with: encoded) as? NSDictionary else { fatalError("Invalid JSON") }
    precondition(before == after, "Schema changed")
    print("PASS existing MediaPipe report round trip: \(url.lastPathComponent), \(report.frames.count) frames")
}
let frame = BenchmarkFrame(frameID: 0, ptsValue: 0, ptsTimescale: 30, milliseconds: 2, poseCount: 0, points: [], error: nil, faceCount: 0, faceObservations: [])
let encoded = try JSONEncoder().encode(frame)
let decoded = try JSONDecoder().decode(BenchmarkFrame.self, from: encoded)
precondition(decoded.faceCount == 0 && decoded.faceObservations?.count == 0 && decoded.poseCount == 0)
print("PASS face-only empty result preserved independently of pose count")
