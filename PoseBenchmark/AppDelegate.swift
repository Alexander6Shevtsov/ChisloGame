import UIKit
import UniformTypeIdentifiers

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = BenchmarkViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}

final class BenchmarkViewController: UIViewController, UIDocumentPickerDelegate {
    private var videoURLs: [URL] = []
    private var modelURL: URL?
    private var reports: [URL] = []
    private var archiveURL: URL?
    private var choosingModel = false
    private var busy = false
    private var queueStates: [String] = []
    private let titleLabel = UILabel()
    private let statusLabel = UILabel()
    private let selectionLabel = UILabel()
    private let modelLabel = UILabel()
    private let queueLabel = UILabel()
    private let overallLabel = UILabel()
    private let overallProgress = UIProgressView(progressViewStyle: .default)
    private let currentProgress = UIProgressView(progressViewStyle: .default)
    private let videoButton = UIButton(type: .system)
    private let modelButton = UIButton(type: .system)
    private let runButton = UIButton(type: .system)
    private let archiveButton = UIButton(type: .system)
    private let shareButton = UIButton(type: .system)
    private let selector = UISegmentedControl(items: ["2D", "3D", "MediaPipe", "Vision Face"])
    private let indicator = UIActivityIndicatorView(style: .medium)
    private let worker = DispatchQueue(label: "benchmark.inference", qos: .userInitiated)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        titleLabel.text = "Experiment 63.2"
        titleLabel.font = .preferredFont(forTextStyle: .largeTitle)
        titleLabel.adjustsFontForContentSizeCategory = true
        titleLabel.numberOfLines = 0
        for label in [statusLabel, selectionLabel, modelLabel, queueLabel, overallLabel] {
            label.numberOfLines = 0
            label.font = .preferredFont(forTextStyle: .body)
            label.adjustsFontForContentSizeCategory = true
        }
        statusLabel.text = "Выберите видео для пакетной обработки."
        selectionLabel.text = "Видео не выбраны"
        modelLabel.text = "Модель не выбрана"
        overallLabel.text = "Обработано: 0 из 0"
        configure(videoButton, title: "Выбрать видео", action: #selector(selectVideo))
        configure(modelButton, title: "Выбрать модель .task", action: #selector(selectModel))
        configure(runButton, title: "Запустить анализ", action: #selector(runBenchmark))
        configure(archiveButton, title: "Экспортировать ZIP", action: #selector(shareArchive))
        configure(shareButton, title: "Экспортировать JSON отдельно", action: #selector(shareReports))
        selector.selectedSegmentIndex = 3
        selector.setEnabled(BenchmarkRunner.mediaPipeAvailable, forSegmentAt: 2)
        selector.addTarget(self, action: #selector(detectorChanged), for: .valueChanged)
        indicator.hidesWhenStopped = true
        let stack = UIStackView(arrangedSubviews: [titleLabel, videoButton, selectionLabel, modelButton, modelLabel, selector, runButton, overallLabel, overallProgress, currentProgress, indicator, statusLabel, queueLabel, archiveButton, shareButton])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 28),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -28),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 22),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -22),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -44)
        ])
        updateControls()
    }

    private func configure(_ button: UIButton, title: String, action: Selector) {
        var configuration = UIButton.Configuration.borderedProminent()
        configuration.title = title
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 12, bottom: 14, trailing: 12)
        button.configuration = configuration
        button.addTarget(self, action: action, for: .touchUpInside)
    }

    @objc private func detectorChanged() { updateControls() }

    @objc private func selectVideo() {
        guard !busy else { return }
        choosingModel = false
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.movie], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = true
        present(picker, animated: true)
    }

    @objc private func selectModel() {
        guard !busy else { return }
        choosingModel = true
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    private nonisolated static func stage(_ source: URL) throws -> URL {
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let manager = FileManager.default
        let directory = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        let destination = directory.appendingPathComponent(source.lastPathComponent)
        do {
            try manager.copyItem(at: source, to: destination)
            return destination
        } catch {
            try? manager.removeItem(at: directory)
            throw error
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard !busy, urls.count > 0 else { return }
        let importingModel = choosingModel
        let selected = importingModel ? Array(urls.prefix(1)) : urls
        setBusy(true)
        statusLabel.text = "Импорт файлов…"
        worker.async { [weak self] in
            var imported: [URL] = []
            var failures: [String] = []
            for source in selected {
                do {
                    if importingModel && source.pathExtension.lowercased() != "task" {
                        throw BenchmarkError.unavailable("Выберите файл Pose Landmarker .task")
                    }
                    imported.append(try Self.stage(source))
                } catch {
                    failures.append("\(source.lastPathComponent): \(error.localizedDescription)")
                }
            }
            let importedURLs = imported
            let importFailures = failures
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                if importingModel, let model = importedURLs.first {
                    if let oldModel = self.modelURL { try? FileManager.default.removeItem(at: oldModel.deletingLastPathComponent()) }
                    self.modelURL = model
                    self.modelLabel.text = "Модель: \(model.lastPathComponent)"
                } else if !importingModel, importedURLs.count > 0 {
                    for previous in self.videoURLs { try? FileManager.default.removeItem(at: previous.deletingLastPathComponent()) }
                    self.videoURLs = importedURLs
                    self.selectionLabel.text = "Выбрано видео: \(importedURLs.count)\n" + importedURLs.map(\.lastPathComponent).joined(separator: "\n")
                }
                self.statusLabel.text = importFailures.count == 0 ? "Готово к запуску." : "Ошибки импорта:\n" + importFailures.joined(separator: "\n")
                self.setBusy(false)
            }
        }
    }

    @objc private func runBenchmark() {
        guard !busy, videoURLs.count > 0, BenchmarkDetector.allCases.indices.contains(selector.selectedSegmentIndex) else { return }
        let detector = BenchmarkDetector.allCases[selector.selectedSegmentIndex]
        let model = modelURL
        guard detector != .mediaPipe || model != nil else { statusLabel.text = "Сначала выберите модель .task"; return }
        let inputs = videoURLs
        let deviceModel = UIDevice.current.model
        let previousReports = reports
        let previousArchive = archiveURL
        reports = []
        archiveURL = nil
        queueStates = inputs.map { "Ожидает: \($0.lastPathComponent)" }
        queueLabel.text = queueStates.joined(separator: "\n")
        overallLabel.text = "Обработано: 0 из \(inputs.count)"
        overallProgress.progress = 0
        currentProgress.progress = 0
        setBusy(true)
        statusLabel.text = "Подготовка…"
        worker.async { [weak self] in
            for report in previousReports { try? FileManager.default.removeItem(at: report) }
            if let previousArchive { try? FileManager.default.removeItem(at: previousArchive) }
            let outcomes = BatchProcessor().run(inputs: inputs, process: { input, index in
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.currentProgress.progress = 0
                    self.statusLabel.text = "\(index + 1)/\(inputs.count): \(input.lastPathComponent)\n\(detector.rawValue): запуск…"
                    self.queueStates[index] = "Обработка: \(input.lastPathComponent)"
                    self.queueLabel.text = self.queueStates.joined(separator: "\n")
                }
                return try autoreleasepool {
                    try BenchmarkRunner().run(video: input, model: model, detector: detector, deviceModel: deviceModel) { count, fraction in
                        DispatchQueue.main.async { [weak self] in
                            guard let self else { return }
                            if let fraction { self.currentProgress.progress = Float(fraction) }
                            self.statusLabel.text = "\(index + 1)/\(inputs.count): \(input.lastPathComponent)\nОбработано кадров: \(count)"
                        }
                    }
                }
            }, completed: { outcome, index in
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    switch outcome.result {
                    case .success:
                        self.queueStates[index] = "Готово: \(outcome.input.lastPathComponent)"
                        self.currentProgress.progress = 1
                    case .failure(let error):
                        self.queueStates[index] = "Ошибка: \(outcome.input.lastPathComponent) — \(error.localizedDescription)"
                    }
                    self.overallLabel.text = "Обработано: \(index + 1) из \(inputs.count)"
                    self.overallProgress.progress = Float(index + 1) / Float(inputs.count)
                    self.queueLabel.text = self.queueStates.joined(separator: "\n")
                }
            })
            let successful = outcomes.compactMap { try? $0.result.get() }
            var archive: URL?
            var archiveError: String?
            if successful.count > 0 {
                DispatchQueue.main.async { [weak self] in self?.statusLabel.text = "Создание ZIP…" }
                let destination = FileManager.default.temporaryDirectory.appendingPathComponent("PoseBenchmark-\(UUID().uuidString).zip")
                do {
                    try BatchArchive().create(reports: successful, destination: destination)
                    archive = destination
                } catch { archiveError = error.localizedDescription }
            }
            let completedArchive = archive
            let completedError = archiveError
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.reports = successful
                self.archiveURL = completedArchive
                self.statusLabel.text = "Готово. JSON: \(successful.count) из \(inputs.count). Ошибок видео: \(inputs.count - successful.count)." + (completedError.map { "\nZIP: \($0)" } ?? "")
                self.setBusy(false)
            }
        }
    }

    private func setBusy(_ running: Bool) {
        busy = running
        if running { indicator.startAnimating() } else { indicator.stopAnimating() }
        UIApplication.shared.isIdleTimerDisabled = running
        updateControls()
    }

    private func updateControls() {
        videoButton.isEnabled = !busy
        modelButton.isEnabled = !busy && BenchmarkRunner.mediaPipeAvailable
        selector.isEnabled = !busy
        let hasDetector = BenchmarkDetector.allCases.indices.contains(selector.selectedSegmentIndex)
        let needsModel = hasDetector && BenchmarkDetector.allCases[selector.selectedSegmentIndex] == .mediaPipe
        runButton.isEnabled = !busy && videoURLs.count > 0 && hasDetector && (!needsModel || modelURL != nil)
        archiveButton.isEnabled = !busy && archiveURL != nil
        shareButton.isEnabled = !busy && reports.count > 0
    }

    @objc private func shareArchive() {
        guard !busy, let archiveURL else { return }
        share([archiveURL], from: archiveButton)
    }

    @objc private func shareReports() {
        guard !busy, reports.count > 0 else { return }
        share(reports, from: shareButton)
    }

    private func share(_ files: [URL], from button: UIButton) {
        let controller = UIActivityViewController(activityItems: files, applicationActivities: nil)
        controller.popoverPresentationController?.sourceView = button
        controller.popoverPresentationController?.sourceRect = button.bounds
        present(controller, animated: true)
    }
}
