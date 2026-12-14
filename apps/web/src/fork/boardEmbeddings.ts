// Potion-base-8M, revision bf8b056651a2c21b8d2565580b8569da283cab23.
// The length-prefixed JSON header contains the model URL, MIT license and WordPiece
// vocabulary. Each row stores max(abs(weight))/127 in the scale table, then 256 int8s.
const width = 256;

export function readEmbeddings(data: ArrayBuffer) {
  const length = new DataView(data).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  const words: string[] = header.vocabulary;
  const vocabulary = new Map(words.map((word, i) => [word, i]));
  const scales = new Float32Array(data, 4 + length, words.length);
  const codes = new Int8Array(data, scales.byteOffset + scales.byteLength, words.length * width);

  function pieces(word: string) {
    const indices: number[] = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      for (; end > start; end--) {
        const index = vocabulary.get((start ? "##" : "") + word.slice(start, end));
        if (index === undefined) continue;
        indices.push(index);
        break;
      }
      if (start === end) return [];
      start = end;
    }
    return indices;
  }

  return (text: string) => {
    const vector = new Float32Array(width);
    const tokens = text
      .normalize("NFD")
      .toLowerCase()
      .replace(/\p{M}/gu, "")
      .match(/[\p{L}\p{N}]+/gu);
    for (const token of tokens ?? []) {
      if (token.length > 64) continue;
      for (const index of pieces(token)) {
        const scale = scales[index] ?? 0;
        for (let j = 0; j < width; j++)
          vector[j] = (vector[j] ?? 0) + scale * (codes[index * width + j] ?? 0);
      }
    }
    const norm = Math.hypot(...vector) || 1;
    return vector.map((x) => x / norm);
  };
}

export type Embed = ReturnType<typeof readEmbeddings>;

export function similarity(a: Float32Array, b: Float32Array) {
  let result = 0;
  for (let i = 0; i < a.length; i++) result += (a[i] ?? 0) * (b[i] ?? 0);
  return result;
}
