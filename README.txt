Experiment63.2 — PoseBenchmark Face (research build)

Install separately: open PoseBenchmark.xcodeproj in Xcode, select physical iPhone, select your development team if required, build/run. iOS 17+; bundle com.repscounter.PoseBenchmark.Face. Existing PoseBenchmark Batch is not replaced. Existing SwiftPM and signing configuration preserved except bundle/display name. This package is an unbuilt research project: Linux syntax parsing and pure Swift validation passed, Apple SDK compilation and physical device runtime unverified.

Select Vision Face (default). Choose videos using Files multiselect. No .task model is needed for Vision Face. Press Запустить анализ and export ZIP. For initial experiment, choose original unmodified files:
Experiment82_3_Strict_Front.mp4 (163)
Experiment82_3_Strict_HighAngle.mp4 (152)
Experiment82_6_Borderline_Front.mp4 (120)
Experiment82_6_Jump_Assisted.mp4 (179)
Experiment82_8_Overhand.mp4 (176)
Experiment82_8_Underhand.mp4 (194)
Total 6 JSON, 984 frames. Preserve exact input hashes by copying without re-encoding.

Vision Face: per decoded upright frame VNDetectFaceLandmarksRequest, exports independent schemaVersion 3, detector Vision Face, original SHA256/frameID/PTS/dimensions, faceCount and faceObservations. Each face has index (local to frame, not identity), normalized top-left bounds and observation confidence, arrays of indexed contour/outerLips/nose/leftEye/rightEye coordinates. Missing regions empty, no detection faceCount=0 and empty array; failed request recorded in error. All detected faces are exported without identity association; invalid bounds skipped. poseCount=0 and points=[] intentionally; body engine must not use these reports as body coordinates. Confidence is observation-level, not per-point visibility. Coordinates may extend outside image; no fabricated point. No chin point selected by assumption; later compare contour to video and align with the old pose JSON by input SHA/frameID/PTS. Face mode does not evaluate repetitions or detect bar. Processing time is separate Vision request, not combined live benchmark.

2D, 3D, MediaPipe modes retain original schemaVersion 2 and filenames; optional face fields absent. Existing body inference branches unchanged. Four actual body JSON (647 frames) decoded/re-encoded with identical parsed content under updated report types. Batch ZIP tests passed. Reproducible pure Swift tests in Validation. Apple Vision API reference: https://developer.apple.com/documentation/vision/vnfacelandmarks2d .
