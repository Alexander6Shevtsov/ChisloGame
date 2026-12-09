import Foundation

struct TestFailure: Error {}
let manager = FileManager.default
let arguments = CommandLine.arguments
let destination = URL(fileURLWithPath: arguments[1], isDirectory: true)
try manager.createDirectory(at: destination, withIntermediateDirectories: true)
var inputs: [URL] = []
for index in 0..<4 {
    inputs.append(destination.appendingPathComponent("input-\(index).mp4"))
}
var visits: [Int] = []
var completed: [Int] = []
let outcomes = BatchProcessor().run(inputs: inputs, process: { input, index in
    precondition(visits == Array(0..<index))
    precondition(completed == Array(0..<index))
    visits.append(index)
    if index == 1 { throw TestFailure() }
    let report = destination.appendingPathComponent("отчёт-\(index).json")
    let payload = try JSONSerialization.data(withJSONObject: ["inputName": input.lastPathComponent, "data": String(repeating: "abcdef", count: 100000)])
    try payload.write(to: report)
    return report
}, completed: { outcome, index in
    precondition(outcome.input == inputs[index])
    completed.append(index)
})
precondition(visits == [0, 1, 2, 3] && completed == visits)
let successful = outcomes.compactMap { try? $0.result.get() }
precondition(successful.count == 3)
if case .failure = outcomes[1].result {} else { fatalError("Expected failure") }
print("PASS sequential execution, failure isolation, result ordering (4 attempts, 3 reports)")
let empty = BatchProcessor().run(inputs: [], process: { _, _ in fatalError("Unexpected input") }, completed: { _, _ in fatalError("Unexpected completion") })
precondition(empty.count == 0)
print("PASS empty batch")
let archive = destination.appendingPathComponent("reports.zip")
try BatchArchive().create(reports: successful, destination: archive)
print("PASS ZIP creation with UTF-8 filenames and multi-chunk payloads")
let singleArchive = destination.appendingPathComponent("single.zip")
try BatchArchive().create(reports: [successful[0]], destination: singleArchive)
print("PASS single report archive")
let emptyReport = destination.appendingPathComponent("empty.json")
try Data().write(to: emptyReport)
try BatchArchive().create(reports: [emptyReport], destination: destination.appendingPathComponent("empty-file.zip"))
print("PASS zero-byte file archive")
for (index, entries) in [[], [successful[0], successful[0]], [inputs[0]], [destination.appendingPathComponent("missing.json")]].enumerated() {
    let invalid = destination.appendingPathComponent("invalid-\(index).zip")
    do {
        try BatchArchive().create(reports: entries, destination: invalid)
        fatalError("Expected archive failure")
    } catch {
        precondition(!manager.fileExists(atPath: invalid.path))
    }
}
print("PASS empty/duplicate/non-JSON/missing input rejection and partial ZIP cleanup")
let before = try Data(contentsOf: archive)
do {
    try BatchArchive().create(reports: successful, destination: archive)
    fatalError("Expected existing destination failure")
} catch {
    let after = try Data(contentsOf: archive)
    precondition(before == after)
}
print("PASS existing archive is not overwritten")
if arguments.count > 2 {
    let realReports = arguments.dropFirst(2).map { URL(fileURLWithPath: $0) }
    try BatchArchive().create(reports: realReports, destination: destination.appendingPathComponent("real-reports.zip"))
    print("PASS archive with \(realReports.count) real coordinate reports")
}

let bounds = CGRect(x: 0.2, y: 0.3, width: 0.4, height: 0.5)
let point = FaceBenchmarkPoint.fromRegion(index: 7, position: CGPoint(x: 0.25, y: 0.4), bounds: bounds)
precondition(point?.index == 7)
precondition(abs((point?.imageX ?? -1) - 0.3) < 0.000001)
precondition(abs((point?.imageY ?? -1) - 0.5) < 0.000001)
let lowerLeft = FaceBenchmarkPoint.fromRegion(index: 0, position: .zero, bounds: bounds)
let upperRight = FaceBenchmarkPoint.fromRegion(index: 1, position: CGPoint(x: 1, y: 1), bounds: bounds)
precondition(abs((lowerLeft?.imageY ?? -1) - 0.7) < 0.000001)
precondition(abs((upperRight?.imageY ?? -1) - 0.2) < 0.000001)
precondition(FaceBenchmarkPoint.fromRegion(index: 0, position: CGPoint(x: CGFloat.nan, y: 0), bounds: bounds) == nil)
precondition(FaceBenchmarkBounds(bounds: .zero) == nil)
guard let faceBounds = FaceBenchmarkBounds(bounds: bounds), let point else { fatalError("Missing converted values") }
precondition(abs(faceBounds.imageY - 0.2) < 0.000001)
let face = FaceBenchmarkObservation(index: 0, bounds: faceBounds, confidence: 0.9, contour: [point], outerLips: [], nose: [], leftEye: [], rightEye: [])
let encoded = try JSONEncoder().encode(face)
let decoded = try JSONDecoder().decode(FaceBenchmarkObservation.self, from: encoded)
precondition(decoded == face)
print("PASS face coordinate transform, bounding box, non-finite rejection and Codable round trip")
