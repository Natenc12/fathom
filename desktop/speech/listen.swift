// Fathom's speech helper. It turns speech into text with the Mac's own on-device
// recognizer and prints one JSON object per line on stdout.
//
// Audio never leaves the computer: every request sets requiresOnDeviceRecognition,
// and when the Mac cannot recognize on the device this program says so and stops. It
// never falls back to Apple's server recognition.
//
// Events: listening, level (0 to 1), text (partial or final), unavailable, stopped.
// Stop it by writing a line to stdin, closing stdin, or sending SIGTERM.
// With --file <audio> it reads that file instead of the microphone, so the recognizer can
// be exercised without one.
import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)

func say(_ event: [String: Any]) {
	guard let data = try? JSONSerialization.data(withJSONObject: event, options: [.sortedKeys]),
		let line = String(data: data, encoding: .utf8)
	else { return }
	print(line)
}

func unavailable(_ why: String, _ message: String) -> Never {
	say(["event": "unavailable", "why": why, "message": message])
	exit(0)
}

func levelOf(_ buffer: AVAudioPCMBuffer) -> Double {
	guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
	var sum: Float = 0
	for index in 0..<Int(buffer.frameLength) { sum += samples[index] * samples[index] }
	let rms = (sum / Float(buffer.frameLength)).squareRoot()
	// Speech sits well below full scale; this maps quiet to loud onto 0...1.
	return Double(min(1, rms * 8))
}

final class Listener {
	let recognizer: SFSpeechRecognizer
	var engine = AVAudioEngine()
	var earlierEngines: [AVAudioEngine] = []
	var changes = 0
	var task: SFSpeechRecognitionTask?
	var finished = false
	var stopping = false
	var heardWords = false
	let lock = NSLock()
	var peak = 0.0
	var spoken = ""
	var lastText = ""
	var utteranceEnded = false

	func noteLevel(_ level: Double) {
		lock.lock()
		peak = max(peak, level)
		lock.unlock()
	}

	func wasSound() -> Bool {
		lock.lock()
		defer { lock.unlock() }
		return peak >= 0.02
	}

	init(_ recognizer: SFSpeechRecognizer) { self.recognizer = recognizer }

	func finish() {
		if finished { return }
		finished = true
		engine.stop()
		engine.inputNode.removeTap(onBus: 0)
		say(["event": "stopped"])
		exit(0)
	}

	func follow(_ request: SFSpeechRecognitionRequest) {
		task = recognizer.recognitionTask(with: request) { result, error in
			if let result = result {
				// The recognizer will invent a word such as "No" for pure silence, so words
				// are passed on only when the audio itself carried some sound.
				if !self.wasSound() {
					if result.isFinal { self.finish() }
					return
				}
				let current = result.bestTranscription.formattedString
				// The recognizer marks the end of each utterance with speech metadata; the next result
				// then starts a new transcription holding only the next sentence, so the words heard
				// so far are kept and the new ones are added to them.
				// A result that only repeats the finished sentence leaves the mark set, so that sentence
				// is saved once, when the next one starts.
				if self.utteranceEnded && current != self.lastText {
					self.spoken += self.lastText + " "
					self.utteranceEnded = false
				}
				self.lastText = current
				let text = (self.spoken + current).trimmingCharacters(in: .whitespaces)
				if !text.isEmpty { self.heardWords = true }
				if result.speechRecognitionMetadata != nil { self.utteranceEnded = true }
				say(["event": "text", "text": text, "final": result.isFinal])
				if result.isFinal { self.finish() }
			} else if let error = error as NSError? {
				// Code 1110 is "no speech detected": a quiet stop, not a failure to report.
				if self.stopping || self.heardWords || error.code == 1110 {
					self.finish()
				} else {
					unavailable(
						"recognizer",
						"Speech recognition stopped working. Check that Dictation is turned on in System Settings, Keyboard, Dictation, then try again.")
				}
			}
		}
	}

	struct NoSound: Error {}

	// The recognizer keeps getting sound in the format it started with, whichever microphone it comes from.
	func record(into request: SFSpeechAudioBufferRecognitionRequest, as wanted: AVAudioFormat) throws {
		let input = engine.inputNode
		let format = input.outputFormat(forBus: 0)
		guard format.sampleRate > 0 && format.channelCount > 0 else { throw NoSound() }
		let converter = format == wanted ? nil : AVAudioConverter(from: format, to: wanted)
		if format != wanted && converter == nil { throw NoSound() }
		input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
			let level = levelOf(buffer)
			self.noteLevel(level)
			say(["event": "level", "level": level])
			guard let converter = converter else {
				request.append(buffer)
				return
			}
			let room = AVAudioFrameCount(Double(buffer.frameLength) * wanted.sampleRate / format.sampleRate) + 32
			guard let converted = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: room) else { return }
			var given = false
			converter.convert(to: converted, error: nil) { _, status in
				status.pointee = given ? .noDataNow : .haveData
				defer { given = true }
				return given ? nil : buffer
			}
			if converted.frameLength > 0 { request.append(converted) }
		}
		engine.prepare()
		try engine.start()
	}

	// The Mac stops the engine when the microphone changes, for example when headphones connect.
	// An engine keeps the old microphone's format, so a new one takes over. The new microphone can
	// need a moment before it gives sound, so this tries for about three seconds in all.
	func microphoneChanged(_ request: SFSpeechAudioBufferRecognitionRequest, _ format: AVAudioFormat) {
		if finished || stopping || engine.isRunning { return }
		changes += 1
		if changes > 10 {
			unavailable("microphone-changed", "The microphone changed, so Fathom stopped listening. Press the microphone to go on.")
		}
		earlierEngines.append(engine)
		engine = AVAudioEngine()
		do {
			try record(into: request, as: format)
		} catch {
			DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.microphoneChanged(request, format) }
		}
	}

	func fromMicrophone() {
		let request = SFSpeechAudioBufferRecognitionRequest()
		request.requiresOnDeviceRecognition = true
		request.shouldReportPartialResults = true
		request.addsPunctuation = true
		let format = engine.inputNode.outputFormat(forBus: 0)
		guard format.sampleRate > 0 else {
			unavailable("no-microphone", "No microphone was found. Connect one, then try again.")
		}
		NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) { _ in
			DispatchQueue.main.async { self.microphoneChanged(request, format) }
		}
		do {
			try record(into: request, as: format)
		} catch {
			unavailable("no-microphone", "The microphone could not be opened. Close other apps that are recording, then try again.")
		}
		say(["event": "listening"])
		follow(request)
		DispatchQueue.global().async {
			_ = readLine()
			self.stopping = true
			request.endAudio()
			// The last words come back only after the audio ends; wait for them before exiting.
			DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { self.finish() }
		}
	}

	func fromFile(_ path: String) {
		guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)),
			let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)),
			(try? file.read(into: buffer)) != nil
		else {
			unavailable("recognizer", "Speech recognition stopped working. Check that Dictation is turned on in System Settings, Keyboard, Dictation, then try again.")
		}
		let request = SFSpeechAudioBufferRecognitionRequest()
		request.requiresOnDeviceRecognition = true
		request.shouldReportPartialResults = true
		request.addsPunctuation = true
		say(["event": "listening"])
		let level = levelOf(buffer)
		noteLevel(level)
		say(["event": "level", "level": level])
		follow(request)
		request.append(buffer)
		// A quick live stop leaves about this much quiet after the last word; a file ends right on the word, which clips it.
		let tail = AVAudioFrameCount(file.processingFormat.sampleRate * 0.3)
		if let quiet = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: tail) {
			quiet.frameLength = tail
			for channel in 0..<Int(file.processingFormat.channelCount) {
				memset(quiet.floatChannelData![channel], 0, Int(tail) * MemoryLayout<Float>.size)
			}
			request.append(quiet)
		}
		request.endAudio()
	}
}

signal(SIGTERM, SIG_IGN)
let terminate = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
terminate.setEventHandler {
	say(["event": "stopped"])
	exit(0)
}
terminate.resume()

let arguments = CommandLine.arguments
let filePath = arguments.firstIndex(of: "--file").flatMap { index in
	index + 1 < arguments.count ? arguments[index + 1] : nil
}

SFSpeechRecognizer.requestAuthorization { status in
	DispatchQueue.main.async {
		switch status {
		case .authorized: break
		case .denied:
			unavailable("denied", "Speech recognition is turned off for Fathom. Turn it on in System Settings, Privacy & Security, Speech Recognition.")
		case .restricted:
			unavailable("restricted", "Speech recognition is not allowed on this Mac.")
		default:
			unavailable("denied", "Speech recognition was not allowed. Turn it on in System Settings, Privacy & Security, Speech Recognition.")
		}
		guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(),
			recognizer.isAvailable
		else {
			unavailable("recognizer", "Speech recognition is not available right now.")
		}
		guard recognizer.supportsOnDeviceRecognition else {
			unavailable(
				"on-device",
				"This Mac cannot recognize speech without sending audio to Apple, so voice input is off. Fathom never sends your audio away.")
		}
		let listener = Listener(recognizer)
		keep = listener
		if let filePath = filePath {
			listener.fromFile(filePath)
		} else {
			AVCaptureDevice.requestAccess(for: .audio) { allowed in
				DispatchQueue.main.async {
					if allowed {
						listener.fromMicrophone()
					} else {
						unavailable("microphone-denied", "Microphone access is turned off for Fathom. Turn it on in System Settings, Privacy & Security, Microphone.")
					}
				}
			}
		}
	}
}

var keep: Listener?
RunLoop.main.run()
