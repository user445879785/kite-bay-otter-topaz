/**
 * The @mediapipe/tasks-vision version whose WASM runtime is fetched from the
 * CDN. It must equal the installed package's version: the JS bundle and the
 * WASM it drives are built together, and a mismatch can fail in ways that
 * only show on a phone. mediapipe-version.test.ts checks the two agree, so
 * bumping the dependency without bumping this fails the tests.
 */
export const TASKS_VISION_VERSION = "0.10.35";
