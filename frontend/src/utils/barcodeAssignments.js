export const fillMissingBarcodes = (existing, generated, count = existing.length) => {
  let generatedIndex = 0;
  return Array.from({ length: count }, (_, index) => {
    const current = String(existing[index] || '');
    if (current.trim()) return current;
    const barcode = String(generated[generatedIndex] || '');
    generatedIndex += 1;
    return barcode;
  });
};
