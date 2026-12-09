import AVFoundation
import CoreImage
import CoreVideo
import CoreMedia
import CoreGraphics
import CryptoKit
import Foundation
import ImageIO
import Vision
import simd
#if canImport(MediaPipeTasksVision)
import MediaPipeTasksVision
#endif

struct BenchmarkPoint: Codable {
    let name: String
    let imageX: Double?
    let imageY: Double?
    let worldX: Double?
    let worldY: Double?
    let worldZ: Double?
    let confidence: Double?
    let visibility: Double?
    let presence: Double?
    var imageZ: Double? = nil
    var worldVisibility: Double? = nil
    var worldPresence: Double? = nil
}

struct BenchmarkFrame: Codable {
    let frameID: Int
    let ptsValue: Int64
    let ptsTimescale: Int32
    let milliseconds: Double
    let poseCount: Int
    let points: [BenchmarkPoint]
    let error: String?
    var thermalState: Int? = nil
    var detectorTimestampMilliseconds: Int? = nil
    var faceCount: Int? = nil
    var faceObservations: [FaceBenchmarkObservation]? = nil
}

struct BenchmarkReport: Codable {
    let detector: String
    let revision: String
    let inputName: String
    let inputSHA256: String
    let modelSHA256: String?
    let systemVersion: String
    let deviceModel: String
    let width: Int
    let height: Int
    let thermalStart: Int
    let thermalEnd: Int
    let frames: [BenchmarkFrame]
    var schemaVersion: Int? = nil
    var modelName: String? = nil
    var delegate: String? = nil
    var sourceOrientation: UInt32? = nil
    var imageCoordinateSystem: String? = nil
    var worldCoordinateSystem: String? = nil
}

enum BenchmarkError: LocalizedError {
    case unavailable(String)
    var errorDescription: String? {
        switch self { case .unavailable(let message): return message }
    }
}

enum BenchmarkDetector: String, CaseIterable {
    case vision2D = "Vision 2D"
    case vision3D = "Vision 3D"
    case mediaPipe = "MediaPipe"
    case visionFace = "Vision Face"
}

private func finite(_ value: Double) -> Double? {
    value.isFinite ? value : nil
}

private func imageOrientation(_ transform: CGAffineTransform) throws -> CGImagePropertyOrientation {
    let matrix = [transform.a, transform.b, transform.c, transform.d]
    let values = matrix.map { Int($0.rounded()) }
    guard zip(matrix, values).allSatisfy({ abs($0.0 - CGFloat($0.1)) < 0.001 }) else {
        throw BenchmarkError.unavailable("Неподдерживаемая ориентация видеодорожки")
    }
    switch values {
    case [1, 0, 0, 1]: return .up
    case [-1, 0, 0, 1]: return .upMirrored
    case [-1, 0, 0, -1]: return .down
    case [1, 0, 0, -1]: return .downMirrored
    case [0, 1, -1, 0]: return .right
    case [0, -1, 1, 0]: return .left
    case [0, 1, 1, 0]: return .leftMirrored
    case [0, -1, -1, 0]: return .rightMirrored
    default: throw BenchmarkError.unavailable("Неподдерживаемая матрица ориентации")
    }
}

private func checksum(_ url: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var digest = SHA256()
    while let chunk = try handle.read(upToCount: 1_048_576), chunk.count > 0 {
        digest.update(data: chunk)
    }
    return digest.finalize().map { String(format: "%02x", $0) }.joined()
}

private let joints2D: [(String, VNHumanBodyPoseObservation.JointName)] = [
    ("leftShoulder", .leftShoulder), ("rightShoulder", .rightShoulder),
    ("leftElbow", .leftElbow), ("rightElbow", .rightElbow),
    ("leftWrist", .leftWrist), ("rightWrist", .rightWrist),
    ("leftHip", .leftHip), ("rightHip", .rightHip),
    ("leftKnee", .leftKnee), ("rightKnee", .rightKnee),
    ("leftAnkle", .leftAnkle), ("rightAnkle", .rightAnkle),
    ("nose", .nose), ("leftEye", .leftEye), ("rightEye", .rightEye),
    ("leftEar", .leftEar), ("rightEar", .rightEar), ("neck", .neck), ("root", .root)
]

private let joints3D: [(String, VNHumanBodyPose3DObservation.JointName)] = [
    ("leftShoulder", .leftShoulder), ("rightShoulder", .rightShoulder),
    ("leftElbow", .leftElbow), ("rightElbow", .rightElbow),
    ("leftWrist", .leftWrist), ("rightWrist", .rightWrist),
    ("leftHip", .leftHip), ("rightHip", .rightHip),
    ("leftKnee", .leftKnee), ("rightKnee", .rightKnee),
    ("leftAnkle", .leftAnkle), ("rightAnkle", .rightAnkle),
    ("topHead", .topHead), ("centerHead", .centerHead), ("root", .root),
    ("spine", .spine), ("centerShoulder", .centerShoulder)
]

final class BenchmarkRunner {
    static var mediaPipeAvailable: Bool {
        #if canImport(MediaPipeTasksVision)
        return true
        #else
        return false
        #endif
    }

    func run(video: URL, model: URL?, detector: BenchmarkDetector, deviceModel: String,
             progress: (Int, Double?) -> Void) throws -> URL {
        let asset = AVURLAsset(url: video)
        guard let track = asset.tracks(withMediaType: .video).first else {
            throw BenchmarkError.unavailable("Видео не содержит видеодорожки")
        }
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw BenchmarkError.unavailable("AVAssetReader output unavailable") }
        reader.add(output)
        let orientation = try imageOrientation(track.preferredTransform)
        let context = CIContext(options: [.cacheIntermediates: false])
        let request2D = VNDetectHumanBodyPoseRequest()
        let request3D = VNDetectHumanBodyPose3DRequest()
        let requestFace = VNDetectFaceLandmarksRequest()
        let inputSHA = try checksum(video)
        var modelSHA: String?
        var revision = detector == .vision2D ? String(request2D.revision) : String(request3D.revision)
        if detector == .visionFace { revision = String(requestFace.revision) }
        #if canImport(MediaPipeTasksVision)
        var landmarker: PoseLandmarker?
        if detector == .mediaPipe {
            guard let model else { throw BenchmarkError.unavailable("Выберите файл модели .task") }
            guard model.pathExtension.lowercased() == "task" else {
                throw BenchmarkError.unavailable("Выберите модель Pose Landmarker в формате .task")
            }
            modelSHA = try checksum(model)
            let options = PoseLandmarkerOptions()
            options.baseOptions.modelAssetPath = model.path
            options.baseOptions.delegate = .CPU
            options.runningMode = .video
            options.numPoses = 1
            landmarker = try PoseLandmarker(options: options)
            revision = "MediaPipeTasksVision 1.2.3; 6c5e473160a803e724cf461c0192978ad40bef9e; VIDEO"
        }
        #else
        if detector == .mediaPipe { throw BenchmarkError.unavailable("Подключите MediaPipeTasksVision через SwiftPM") }
        #endif
        guard reader.startReading() else { throw reader.error ?? BenchmarkError.unavailable("Не удалось начать чтение") }
        let thermalStart = ProcessInfo.processInfo.thermalState.rawValue
        var frames: [BenchmarkFrame] = []
        var width = 0
        var height = 0
        var previousPTS: CMTime?
        var previousMillis: Int?
        var firstPTS: CMTime?
        while let sample = output.copyNextSampleBuffer() {
            let frame = try autoreleasepool { () throws -> BenchmarkFrame in
                let timestamp = CMSampleBufferGetPresentationTimeStamp(sample)
                guard timestamp.isNumeric, let buffer = CMSampleBufferGetImageBuffer(sample) else {
                    throw BenchmarkError.unavailable("Некорректный PTS или отсутствует pixel buffer")
                }
                if let previousPTS, CMTimeCompare(timestamp, previousPTS) <= 0 {
                    throw BenchmarkError.unavailable("PTS не строго возрастают")
                }
                previousPTS = timestamp
                if firstPTS == nil { firstPTS = timestamp }
                let relative = CMTimeSubtract(timestamp, firstPTS ?? timestamp).seconds
                let millis = Int((relative * 1000).rounded())
                if let previousMillis, millis <= previousMillis {
                    throw BenchmarkError.unavailable("Дублирующиеся миллисекунды PTS")
                }
                previousMillis = millis
                let transformed = CIImage(cvPixelBuffer: buffer).oriented(orientation)
                let bounds = transformed.extent.integral
                guard bounds.width > 0, bounds.height > 0 else { throw BenchmarkError.unavailable("Некорректный размер кадра") }
                let upright = transformed.transformed(by: CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY))
                let frameWidth = Int(bounds.width)
                let frameHeight = Int(bounds.height)
                if frames.count > 0 && (width != frameWidth || height != frameHeight) {
                    throw BenchmarkError.unavailable("Размер кадра изменился")
                }
                width = frameWidth
                height = frameHeight
                var destination: CVPixelBuffer?
                let result = CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA,
                    [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &destination)
                guard result == kCVReturnSuccess, let destination else {
                    throw BenchmarkError.unavailable("Не удалось создать upright buffer")
                }
                context.render(upright, to: destination, bounds: CGRect(x: 0, y: 0, width: width, height: height), colorSpace: CGColorSpaceCreateDeviceRGB())
                let started = DispatchTime.now().uptimeNanoseconds
                var points: [BenchmarkPoint] = []
                var poseCount = 0
                var faceCount: Int? = detector == .visionFace ? 0 : nil
                var faceObservations: [FaceBenchmarkObservation]? = detector == .visionFace ? [] : nil
                var failure: String?
                do {
                    switch detector {
                    case .vision2D:
                        let handler = VNImageRequestHandler(cvPixelBuffer: destination, orientation: .up)
                        try handler.perform([request2D])
                        poseCount = request2D.results?.count ?? 0
                        if let observation = request2D.results?.first, poseCount == 1 {
                            points = joints2D.compactMap { name, joint in
                                guard let point = try? observation.recognizedPoint(joint) else { return nil }
                                return BenchmarkPoint(name: name, imageX: finite(Double(point.location.x)), imageY: finite(1 - Double(point.location.y)), worldX: nil, worldY: nil, worldZ: nil, confidence: finite(Double(point.confidence)), visibility: nil, presence: nil)
                            }
                        }
                    case .vision3D:
                        let handler = VNImageRequestHandler(cvPixelBuffer: destination, orientation: .up)
                        try handler.perform([request3D])
                        poseCount = request3D.results?.count ?? 0
                        if let observation = request3D.results?.first, poseCount == 1 {
                            points = joints3D.compactMap { name, joint in
                                guard let point = try? observation.recognizedPoint(joint) else { return nil }
                                let position = point.position.columns.3
                                let projection = try? observation.pointInImage(joint).location
                                return BenchmarkPoint(name: name, imageX: projection.flatMap { finite(Double($0.x)) }, imageY: projection.flatMap { finite(1 - Double($0.y)) }, worldX: finite(Double(position.x)), worldY: finite(Double(position.y)), worldZ: finite(Double(position.z)), confidence: nil, visibility: nil, presence: nil)
                            }
                        }
                    case .visionFace:
                        let handler = VNImageRequestHandler(cvPixelBuffer: destination, orientation: .up)
                        try handler.perform([requestFace])
                        let observations = requestFace.results ?? []
                        faceCount = observations.count
                        faceObservations = observations.enumerated().compactMap { index, observation in
                            guard let bounds = FaceBenchmarkBounds(bounds: observation.boundingBox) else { return nil }
                            func regionPoints(_ region: VNFaceLandmarkRegion2D?) -> [FaceBenchmarkPoint] {
                                guard let region else { return [] }
                                return region.normalizedPoints.enumerated().compactMap { index, position in
                                    FaceBenchmarkPoint.fromRegion(index: index, position: position, bounds: observation.boundingBox)
                                }
                            }
                            let landmarks = observation.landmarks
                            return FaceBenchmarkObservation(index: index, bounds: bounds, confidence: finite(Double(observation.confidence)), contour: regionPoints(landmarks?.faceContour), outerLips: regionPoints(landmarks?.outerLips), nose: regionPoints(landmarks?.nose), leftEye: regionPoints(landmarks?.leftEye), rightEye: regionPoints(landmarks?.rightEye))
                        }
                    case .mediaPipe:
                        #if canImport(MediaPipeTasksVision)
                        guard let landmarker else { throw BenchmarkError.unavailable("Model unavailable") }
                        let image = try MPImage(pixelBuffer: destination)
                        let detection = try landmarker.detect(videoFrame: image, timestampInMilliseconds: millis)
                        poseCount = detection.landmarks.count
                        if let normalized = detection.landmarks.first, poseCount == 1 {
                            let world = detection.worldLandmarks.first ?? []
                            guard normalized.count == 33, world.count == 33 else {
                                throw BenchmarkError.unavailable("MediaPipe вернул неполный набор landmarks")
                            }
                            let names = ["nose", "leftEyeInner", "leftEye", "leftEyeOuter", "rightEyeInner", "rightEye", "rightEyeOuter", "leftEar", "rightEar", "mouthLeft", "mouthRight", "leftShoulder", "rightShoulder", "leftElbow", "rightElbow", "leftWrist", "rightWrist", "leftPinky", "rightPinky", "leftIndex", "rightIndex", "leftThumb", "rightThumb", "leftHip", "rightHip", "leftKnee", "rightKnee", "leftAnkle", "rightAnkle", "leftHeel", "rightHeel", "leftFootIndex", "rightFootIndex"]
                            points = normalized.enumerated().map { index, point in
                                let spatial = world.indices.contains(index) ? world[index] : nil
                                return BenchmarkPoint(name: names.indices.contains(index) ? names[index] : "joint\(index)", imageX: finite(Double(point.x)), imageY: finite(Double(point.y)), worldX: spatial.flatMap { finite(Double($0.x)) }, worldY: spatial.flatMap { finite(Double($0.y)) }, worldZ: spatial.flatMap { finite(Double($0.z)) }, confidence: nil, visibility: point.visibility.flatMap { finite($0.doubleValue) }, presence: point.presence.flatMap { finite($0.doubleValue) }, imageZ: finite(Double(point.z)), worldVisibility: spatial?.visibility.flatMap { finite($0.doubleValue) }, worldPresence: spatial?.presence.flatMap { finite($0.doubleValue) })
                            }
                        }
                        #else
                        throw BenchmarkError.unavailable("MediaPipe not linked")
                        #endif
                    }
                } catch { failure = error.localizedDescription }
                let elapsed = Double(DispatchTime.now().uptimeNanoseconds - started) / 1_000_000
                return BenchmarkFrame(frameID: frames.count, ptsValue: timestamp.value, ptsTimescale: timestamp.timescale, milliseconds: elapsed, poseCount: poseCount, points: points, error: failure, thermalState: ProcessInfo.processInfo.thermalState.rawValue, detectorTimestampMilliseconds: detector == .mediaPipe ? millis : nil, faceCount: faceCount, faceObservations: faceObservations)
            }
            frames.append(frame)
            if frames.count.isMultiple(of: 30) {
                let duration = track.timeRange.duration.seconds
                let elapsed = CMTimeSubtract(CMTime(value: frame.ptsValue, timescale: frame.ptsTimescale), firstPTS ?? .zero).seconds
                let fraction = duration.isFinite && duration > 0 && elapsed.isFinite ? min(1, max(0, elapsed / duration)) : nil
                progress(frames.count, fraction)
            }
        }
        guard reader.status == .completed, frames.count > 0 else {
            throw reader.error ?? BenchmarkError.unavailable("Декодирование не завершилось")
        }
        var report = BenchmarkReport(detector: detector.rawValue, revision: revision, inputName: video.lastPathComponent, inputSHA256: inputSHA, modelSHA256: modelSHA, systemVersion: ProcessInfo.processInfo.operatingSystemVersionString, deviceModel: deviceModel, width: width, height: height, thermalStart: thermalStart, thermalEnd: ProcessInfo.processInfo.thermalState.rawValue, frames: frames)
        report.schemaVersion = detector == .visionFace ? 3 : 2
        report.modelName = detector == .mediaPipe ? model?.lastPathComponent : nil
        report.delegate = detector == .mediaPipe ? "CPU" : "Vision automatic"
        report.sourceOrientation = orientation.rawValue
        report.imageCoordinateSystem = "upright full frame; origin top-left; x right; y down; normalized xy"
        report.worldCoordinateSystem = detector == .mediaPipe
            ? "MediaPipe meters; hip midpoint origin; x right; y down; z toward camera negative; imageZ relative to hips in image-width units"
            : (detector == .vision3D ? "Vision native world coordinates; not directly interchangeable with MediaPipe" : nil)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let prefix = detector == .visionFace ? "Experiment63.2" : "Experiment63"
        let filename = "\(prefix)-\(detector.rawValue.replacingOccurrences(of: " ", with: ""))-\(inputSHA.prefix(10))-\(UUID().uuidString.prefix(8)).json"
        let destination = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        try encoder.encode(report).write(to: destination, options: .atomic)
        return destination
    }
}
