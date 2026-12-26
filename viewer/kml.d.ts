export type MapFileMeta = {
  bbox: [number, number, number, number];
  layers: { name: string; color: string; on: boolean; count: number }[];
  notes: string[];
};
export type MapFile = { layers: unknown[]; meta: MapFileMeta; zipped: boolean };
export function isMapFile(name: string): boolean;
export function readMapFile(file: File): Promise<MapFile>;
export function milesApart(a: number[], b: number[]): number;
export function uploadMapFile(base: string, file: File, read: MapFile, say?: (step: string) => void): Promise<string>;
