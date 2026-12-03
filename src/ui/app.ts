import type { Store } from '../data/db';
import type { Camera } from '../device/camera';
import type { Decoder } from '../device/decoder';
import type { Diagnostics } from '../device/diagnostics';
import type { Updates } from '../device/update';

/** Gemeinsame Dienste der Oberfläche. */
export interface App {
  store: Store;
  camera: Camera;
  decoder: Decoder;
  diag: Diagnostics;
  updates: Updates;
  storageProblem(error: unknown): void;
}
