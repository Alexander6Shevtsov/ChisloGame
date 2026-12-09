import Foundation

struct BatchOutcome {
    let input: URL
    let result: Result<URL, Error>
}

struct BatchProcessor {
    func run(inputs: [URL], process: (URL, Int) throws -> URL, completed: (BatchOutcome, Int) -> Void) -> [BatchOutcome] {
        var outcomes: [BatchOutcome] = []
        for (index, input) in inputs.enumerated() {
            let outcome = BatchOutcome(input: input, result: Result { try process(input, index) })
            outcomes.append(outcome)
            completed(outcome, index)
        }
        return outcomes
    }
}

enum BatchArchiveError: LocalizedError {
    case invalidEntries
    case sizeLimit
    case changedInput
    case cannotCreate

    var errorDescription: String? {
        switch self {
        case .invalidEntries: return "Нет JSON для архива или имена файлов конфликтуют."
        case .sizeLimit: return "Размер или число файлов превышает ограничение ZIP32. Экспортируйте JSON отдельно."
        case .changedInput: return "JSON изменился во время создания архива."
        case .cannotCreate: return "Не удалось создать ZIP."
        }
    }
}

private extension Data {
    mutating func appendInteger<Value: FixedWidthInteger>(_ value: Value) {
        var littleEndian = value.littleEndian
        Swift.withUnsafeBytes(of: &littleEndian) { append(contentsOf: $0) }
    }
}

struct BatchArchive {
    private struct Entry {
        let name: Data
        let checksum: UInt32
        let size: UInt32
        let offset: UInt32
    }

    private static let checksumTable: [UInt32] = (0..<256).map { number in
        var value = UInt32(number)
        for _ in 0..<8 {
            value = (value & 1) == 1 ? (value >> 1) ^ 0xedb88320 : value >> 1
        }
        return value
    }

    private func scan(_ url: URL, consume: (Data) throws -> Void = { _ in }) throws -> (size: UInt32, checksum: UInt32) {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var size: UInt64 = 0
        var checksum: UInt32 = 0xffffffff
        while let chunk = try handle.read(upToCount: 262144), chunk.count > 0 {
            size += UInt64(chunk.count)
            guard size < UInt64(UInt32.max) else { throw BatchArchiveError.sizeLimit }
            for byte in chunk {
                checksum = (checksum >> 8) ^ Self.checksumTable[Int((checksum ^ UInt32(byte)) & 255)]
            }
            try consume(chunk)
        }
        return (UInt32(size), checksum ^ 0xffffffff)
    }

    func create(reports: [URL], destination: URL) throws {
        let names = reports.map(\.lastPathComponent)
        guard reports.count > 0, Set(names).count == names.count,
              names.allSatisfy({ $0.hasSuffix(".json") && $0.utf8.count < Int(UInt16.max) && !$0.contains("/") && !$0.contains("\\") }) else {
            throw BatchArchiveError.invalidEntries
        }
        guard reports.count < Int(UInt16.max) else { throw BatchArchiveError.sizeLimit }
        let manager = FileManager.default
        guard manager.fileExists(atPath: destination.path) == false,
              manager.createFile(atPath: destination.path, contents: nil) else { throw BatchArchiveError.cannotCreate }
        var succeeded = false
        defer { if !succeeded { try? manager.removeItem(at: destination) } }
        let handle = try FileHandle(forWritingTo: destination)
        defer { try? handle.close() }
        var entries: [Entry] = []
        for report in reports {
            let name = Data(report.lastPathComponent.utf8)
            let information = try scan(report)
            let offset = try handle.offset()
            guard offset + 30 + UInt64(name.count) + UInt64(information.size) < UInt64(UInt32.max) else { throw BatchArchiveError.sizeLimit }
            let entry = Entry(name: name, checksum: information.checksum, size: information.size, offset: UInt32(offset))
            var header = Data()
            header.appendInteger(UInt32(0x04034b50))
            header.appendInteger(UInt16(20))
            header.appendInteger(UInt16(0x0800))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(33))
            header.appendInteger(entry.checksum)
            header.appendInteger(entry.size)
            header.appendInteger(entry.size)
            header.appendInteger(UInt16(name.count))
            header.appendInteger(UInt16(0))
            header.append(name)
            try handle.write(contentsOf: header)
            let copied = try scan(report) { chunk in try handle.write(contentsOf: chunk) }
            guard copied.size == entry.size, copied.checksum == entry.checksum else { throw BatchArchiveError.changedInput }
            entries.append(entry)
        }
        let centralStart = try handle.offset()
        for entry in entries {
            var header = Data()
            header.appendInteger(UInt32(0x02014b50))
            header.appendInteger(UInt16(20))
            header.appendInteger(UInt16(20))
            header.appendInteger(UInt16(0x0800))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(33))
            header.appendInteger(entry.checksum)
            header.appendInteger(entry.size)
            header.appendInteger(entry.size)
            header.appendInteger(UInt16(entry.name.count))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt16(0))
            header.appendInteger(UInt32(0))
            header.appendInteger(entry.offset)
            header.append(entry.name)
            try handle.write(contentsOf: header)
        }
        let centralEnd = try handle.offset()
        guard centralEnd + 22 < UInt64(UInt32.max) else { throw BatchArchiveError.sizeLimit }
        var ending = Data()
        ending.appendInteger(UInt32(0x06054b50))
        ending.appendInteger(UInt16(0))
        ending.appendInteger(UInt16(0))
        ending.appendInteger(UInt16(entries.count))
        ending.appendInteger(UInt16(entries.count))
        ending.appendInteger(UInt32(centralEnd - centralStart))
        ending.appendInteger(UInt32(centralStart))
        ending.appendInteger(UInt16(0))
        try handle.write(contentsOf: ending)
        try handle.close()
        succeeded = true
    }
}


struct FaceBenchmarkPoint: Codable, Equatable {
    let index: Int
    let imageX: Double
    let imageY: Double

    static func fromRegion(index: Int, position: CGPoint, bounds: CGRect) -> FaceBenchmarkPoint? {
        let horizontal = Double(bounds.minX + position.x * bounds.width)
        let vertical = 1 - Double(bounds.minY + position.y * bounds.height)
        guard horizontal.isFinite, vertical.isFinite else { return nil }
        return FaceBenchmarkPoint(index: index, imageX: horizontal, imageY: vertical)
    }
}

struct FaceBenchmarkBounds: Codable, Equatable {
    let imageX: Double
    let imageY: Double
    let width: Double
    let height: Double

    init?(bounds: CGRect) {
        let horizontal = Double(bounds.minX)
        let vertical = 1 - Double(bounds.maxY)
        let width = Double(bounds.width)
        let height = Double(bounds.height)
        guard [horizontal, vertical, width, height].allSatisfy(\.isFinite), width > 0, height > 0 else { return nil }
        self.imageX = horizontal
        self.imageY = vertical
        self.width = width
        self.height = height
    }
}

struct FaceBenchmarkObservation: Codable, Equatable {
    let index: Int
    let bounds: FaceBenchmarkBounds
    let confidence: Double?
    let contour: [FaceBenchmarkPoint]
    let outerLips: [FaceBenchmarkPoint]
    let nose: [FaceBenchmarkPoint]
    let leftEye: [FaceBenchmarkPoint]
    let rightEye: [FaceBenchmarkPoint]
}
