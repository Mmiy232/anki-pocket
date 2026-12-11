// Plays a card's sounds: one <audio> element of the app's page, for the app's life.
// License: GNU AGPL, version 3 or later.
//
// Why in the app and not in the card frame: iOS lets a page start audio only from a
// user's gesture (a tap, a key), and an element that has once played that way may play
// again later without one. The card frame is a new page for every side of every card
// (and an opaque-origin frame besides), so it would need a gesture each time; its
// autoplay is unreliable on iOS. The app's page keeps one element: the first gesture
// anywhere in the app (the tap on the deck, usually) starts it, so a question's sound
// plays as the card shows and an answer's when it is revealed, even when the reveal was
// a tap in the card frame (which reaches the app as a message, not as a gesture).
// A sound asked for before any gesture waits for the first one. The sound's file is a
// blob URL of the card (review.ts), freed with the card: `stop()` comes first.

/** A WAV of silence (8 kHz, 8-bit, 80 samples): what the first gesture plays when nothing waits. */
const SILENCE = `data:audio/wav;base64,${btoa(
  String.fromCharCode(
    ...[0x52, 0x49, 0x46, 0x46, 116, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], // "RIFF", size, "WAVE"
    ...[0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x40, 0x1f, 0, 0, 1, 0, 8, 0], // "fmt " PCM mono 8 kHz 8-bit
    ...[0x64, 0x61, 0x74, 0x61, 80, 0, 0, 0], // "data", 80 bytes
    ...new Array<number>(80).fill(128),
  ),
)}`;

const GESTURES = ["touchend", "click", "keydown"] as const;

class SoundPlayer {
  #audio: HTMLAudioElement | undefined;
  /** Sounds still to play after the current one. */
  #queue: string[] = [];
  /** A gesture has started the element: it may play without one now. */
  #started = false;
  /** Sounds asked for before the first gesture. */
  #waiting: string[] = [];
  #listening = false;

  /** The page's <audio> element (made on first use, hidden; tests find it by data-testid="card-audio"). */
  get element(): HTMLAudioElement {
    if (!this.#audio) {
      const audio = document.createElement("audio");
      audio.dataset.testid = "card-audio";
      audio.preload = "auto";
      audio.hidden = true;
      audio.addEventListener("ended", () => this.#next());
      audio.addEventListener("error", () => {
        if (audio.getAttribute("src")?.startsWith("blob:")) {
          console.warn("a card's sound could not be played");
          this.#next();
        }
      });
      document.body.append(audio);
      this.#audio = audio;
    }
    return this.#audio;
  }

  /** Listens for the first gesture in the page (call once at start-up). */
  listen(): void {
    if (this.#listening) {
      return;
    }
    this.#listening = true;
    for (const type of GESTURES) {
      document.addEventListener(type, this.#onGesture, { capture: true });
    }
  }

  #onGesture = (event: Event): void => {
    if (!event.isTrusted || this.#started) {
      return;
    }
    this.#started = true;
    for (const type of GESTURES) {
      document.removeEventListener(type, this.#onGesture, { capture: true });
    }
    const waiting = this.#waiting;
    this.#waiting = [];
    if (waiting.length > 0) {
      this.play(waiting);
    } else {
      // Starts the element within the gesture, so that later sounds may play.
      const audio = this.element;
      audio.src = SILENCE;
      audio.play().catch(() => {});
    }
  };

  /** Stops what plays and plays `urls` one after the other (after the first gesture, if none came yet). */
  play(urls: string[]): void {
    this.stop();
    if (urls.length === 0) {
      return;
    }
    if (!this.#started) {
      this.#waiting = [...urls];
      return;
    }
    this.#queue = urls.slice(1);
    this.#start(urls[0]);
  }

  /** Stops playing and forgets what was to come (before the sounds' blob URLs are freed). */
  stop(): void {
    this.#queue = [];
    this.#waiting = [];
    const audio = this.#audio;
    if (audio && audio.getAttribute("src") !== null) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
  }

  #start(url: string): void {
    const audio = this.element;
    audio.src = url;
    audio.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === "NotAllowedError") {
        // Not allowed yet after all: it waits for the next gesture.
        this.#waiting = [url, ...this.#queue];
        this.#queue = [];
        this.#started = false;
        this.#listening = false;
        this.listen();
      } else if (!(e instanceof DOMException && e.name === "AbortError")) {
        // An AbortError is a stop() or another play() meanwhile.
        console.warn("a card's sound could not be played:", e);
      }
    });
  }

  #next(): void {
    const url = this.#queue.shift();
    if (url !== undefined) {
      this.#start(url);
    }
  }
}

/** The app's sound player. */
export const sound = new SoundPlayer();
