Experiment #63 — MediaPipe Pose Landmarker через официальный SwiftPM

Проект / PoseBenchmark.xcodeproj, UIKit, iOS 17+.
Официальный пакет https://github.com/google-ai-edge/mediapipe закреплён на revision 6c5e473160a803e724cf461c0192978ad40bef9e. Продукт MediaPipeTasksVision добавлен к target и фазе линковки. Манифест этого revision использует бинарники 1.2.3. Общий продукт MediaPipeTasksCommon транзитивно поставляет системные библиотеки и необходимые linker flags. Сторонних обёрток нет.

Запуск на iPhone без терминала
1. Распакуйте архив, откройте PoseBenchmark.xcodeproj в Xcode. Дождитесь разрешения Swift Package Dependencies. Повторно добавлять пакет вручную не требуется. Если скачивание прервалось, выберите File > Packages > Resolve Package Versions. При обновлении среды сохраните Package.resolved, который создаст Xcode.
2. В target PoseBenchmark > Signing & Capabilities выберите вашу Team. При необходимости задайте уникальный Bundle Identifier. Выберите физический iPhone (iOS 17+), включите Developer Mode при запросе и нажмите Run. Для сравнения производительности выберите Edit Scheme > Run > Build Configuration > Release и повторяйте одинаковую конфигурацию.
3. Скачайте модели по ссылкам ниже в «Файлы» iPhone. Модели не включены в проект. Кнопка выбора .task позволяет последовательно использовать Lite, Full и Heavy. Проверяется расширение, затем фактическую совместимость содержимого проверяет официальный PoseLandmarker при создании. Имя файла не используется как признак типа модели; точный файл идентифицируется SHA-256.
4. Выберите оригинальное видео через «Выбрать видео». Используйте один файл для всех детекторов. Выберите «MediaPipe», затем «Выбрать модель .task» и «Запустить анализ». Сегмент активен при успешном импорте модуля SwiftPM. Во время анализа не блокируйте iPhone, дождитесь сообщения о готовности.
5. Нажмите «Экспортировать JSON» и сохраните в «Файлы». Повторите с двумя другими моделями. Vision 2D и Vision 3D запускаются тем же способом на том же выбранном видео.
6. Для проверки сопоставьте inputSHA256, число frames и пары ptsValue/ptsTimescale между отчётами. У успешного кадра MediaPipe poseCount=1, points=33. Нулевая поза и ошибка детектора сохраняются отдельной строкой кадра. Проверьте error для всех кадров, metadata модели и thermalState. Повторите с портретным, горизонтальным и зеркально размеченным роликом; стороны относятся к анатомии человека.

Официальные модели версии 1
Lite https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
Full https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
Heavy https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task

Обработка и экспорт
MediaPipe работает синхронно в VIDEO, numPoses=1, явно выбран CPU. AVAssetReader декодирует все кадры по очереди, следующий кадр читается после обработки текущего. Ограничителя FPS и liveStream нет. Для SDK используется PTS относительно первого кадра, округлённый до миллисекунд; абсолютный исходный рациональный PTS сохранён в ptsValue/ptsTimescale. detectorTimestampMilliseconds показывает точное число, переданное SDK. Повторяющийся/обратный PTS и коллизия миллисекунд прерывают прогон с ошибкой, кадры ради монотонности не удаляются и время не синтезируется.
Все детекторы получают одинаковый полный upright BGRA-буфер. Поворот и зеркальность preferredTransform применяются ровно один раз существующим CoreImage-путём. MediaPipe получает MPImage без дополнительного поворота. sourceOrientation сохраняет исходное значение EXIF 1–8. Координаты imageX/imageY имеют начало слева сверху, X вправо, Y вниз. imageZ сохраняет нормализованный Z MediaPipe без преобразований. worldX/Y/Z — исходные метрические координаты MediaPipe относительно середины таза. World Vision 3D имеет другую систему отсчёта; прямое вычитание координат разных SDK некорректно. Для сравнения подходят проекции общих суставов и внутримодельные углы с учётом геометрии. Нормализованные координаты не обрезаются до [0,1].
В каждом из 33 landmarks сохранены visibility/presence и worldVisibility/worldPresence, если их вернул SDK. Confidence отсутствует у MediaPipe и не подменяется visibility. Отсутствующие/нечисловые величины остаются необязательными. При неожиданном числе landmarks записывается ошибка кадра вместо неполного набора.
schemaVersion=2 расширяет существующую JSON-схему необязательными полями. Старые поля и milliseconds сохраняют смысл. milliseconds включает вызов детектора и извлечение результата, исключает подготовку BGRA, чтение видео, SHA и JSON. Это длительность обработки, а не время кадра. Экспорт содержит modelName, modelSHA256, inputSHA256, revision, delegate, sourceOrientation, описание координат, thermalStart/End и thermalState каждого кадра. Вызовы Vision 2D/3D сохранены побайтно.

Проверки в Linux
Синтаксический разбор обоих Swift-файлов, проверка plist проекта и Info.plist успешны. Контрольная сумма скачанного официального бинарника Vision совпала с Package.swift. Два приложенных отчёта Vision 2D/3D по 2281 кадру успешно декодированы новыми структурами и повторно закодированы с сохранением числа кадров, исходных PTS и SHA. Новые поля landmarks прошли Codable roundtrip. В адаптере проверено 33 имени. Полная компиляция Apple SDK, разрешение зависимостей Xcode и реальная инференция трёх моделей в Linux недоступны. Прямые HEAD-запросы к хранилищу моделей заблокированы сетевой политикой среды; ссылки подтверждены официальным примером Google, модели скачать на Mac/iPhone.
Отчёт, как и в исходном приложении, копится в памяти до экспорта. Используйте короткие видео, например 10–30 секунд, на одном человеке. Полнота кадров не означает наличие позы на каждом кадре. Бенчмарк не измеряет энергопотребление. Для сравнения дайте телефону остыть, чередуйте порядок моделей, сохраняйте одинаковый режим сборки и проверяйте thermalState.

Источники
https://developers.google.com/edge/mediapipe/solutions/setup_ios
https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker
https://github.com/google-ai-edge/mediapipe/blob/6c5e473160a803e724cf461c0192978ad40bef9e/Package.swift
https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/tasks/pose-landmarker.ts
