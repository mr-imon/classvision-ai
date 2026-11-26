/**
 * Image helpers for the in-browser face pipeline.
 *
 * Everything in this module works on plain objects shaped like the DOM
 * `ImageData` interface:
 *
 *   { width, height, data: Uint8ClampedArray }   // RGBA, row major
 *
 * Keeping the format primitive means the same code runs on a canvas in the
 * browser and on raw bytes in a Node test script.
 */

/** Create an empty RGBA buffer. */
export function createImage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/**
 * Bilinear resize. This mirrors `cv::resize(..., INTER_LINEAR)` closely
 * enough for the detector input and for the aligned face crop.
 */
export function resizeImage(image, targetWidth, targetHeight) {
  const { width, height, data } = image;
  const out = createImage(targetWidth, targetHeight);

  if (width === targetWidth && height === targetHeight) {
    out.data.set(data);
    return out;
  }
  if (!width || !height) return out;

  const scaleX = width / targetWidth;
  const scaleY = height / targetHeight;

  for (let y = 0; y < targetHeight; y += 1) {
    const srcY = Math.min(height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(srcY);
    const y1 = Math.min(height - 1, y0 + 1);
    const wy = srcY - y0;

    for (let x = 0; x < targetWidth; x += 1) {
      const srcX = Math.min(width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(srcX);
      const x1 = Math.min(width - 1, x0 + 1);
      const wx = srcX - x0;

      const i00 = (y0 * width + x0) * 4;
      const i01 = (y0 * width + x1) * 4;
      const i10 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const o = (y * targetWidth + x) * 4;

      for (let c = 0; c < 3; c += 1) {
        const top = data[i00 + c] * (1 - wx) + data[i01 + c] * wx;
        const bottom = data[i10 + c] * (1 - wx) + data[i11 + c] * wx;
        out.data[o + c] = top * (1 - wy) + bottom * wy;
      }
      out.data[o + 3] = 255;
    }
  }
  return out;
}

/** Copy an image into a larger buffer, padding the right/bottom with black. */
export function padImage(image, targetWidth, targetHeight) {
  const out = createImage(targetWidth, targetHeight);
  const copyWidth = Math.min(image.width, targetWidth);
  const copyHeight = Math.min(image.height, targetHeight);
  const rowBytes = copyWidth * 4;

  for (let y = 0; y < copyHeight; y += 1) {
    const from = y * image.width * 4;
    out.data.set(image.data.subarray(from, from + rowBytes), y * targetWidth * 4);
  }
  return out;
}

/**
 * Convert an RGBA image into the CHW float32 tensor the ONNX models expect.
 * `swapRedBlue` mirrors OpenCV's `blobFromImage(..., swapRB=...)`.
 */
export function toTensor(image, swapRedBlue = true) {
  const { width, height, data } = image;
  const plane = width * height;
  const tensor = new Float32Array(plane * 3);

  for (let i = 0; i < plane; i += 1) {
    const p = i * 4;
    if (swapRedBlue) {
      tensor[i] = data[p + 2];
      tensor[plane + i] = data[p + 1];
      tensor[plane * 2 + i] = data[p];
    } else {
      tensor[i] = data[p];
      tensor[plane + i] = data[p + 1];
      tensor[plane * 2 + i] = data[p + 2];
    }
  }
  return tensor;
}

/** Luminance plane (ITU-R BT.601), matching `cv::cvtColor(..., BGR2GRAY)`. */
export function toGrayscale(image) {
  const { width, height, data } = image;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    gray[i] = 0.114 * data[p] + 0.587 * data[p + 1] + 0.299 * data[p + 2];
  }
  return gray;
}

/**
 * Variance of the Laplacian — the classic blur estimate used by the capture
 * quality score. `cv::Laplacian(..., CV_64F).var()`.
 */
export function laplacianVariance(gray, width, height) {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSquares = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const value =
        gray[i - width - 1] +
        gray[i - width] +
        gray[i - width + 1] +
        gray[i - 1] +
        gray[i + 1] +
        gray[i + width - 1] +
        gray[i + width] +
        gray[i + width + 1] -
        8 * gray[i];
      sum += value;
      sumSquares += value * value;
      count += 1;
    }
  }
  if (!count) return 0;
  const mean = sum / count;
  return sumSquares / count - mean * mean;
}

/** Mean luminance of an image (used as the "brightness" quality signal). */
export function meanBrightness(image) {
  const { data } = image;
  const pixels = data.length / 4;
  if (!pixels) return 0;
  let total = 0;
  for (let i = 0; i < pixels; i += 1) {
    const p = i * 4;
    total += 0.114 * data[p] + 0.587 * data[p + 1] + 0.299 * data[p + 2];
  }
  return total / pixels;
}

/**
 * Read the current pixels of a canvas / video element into an ImageData-like
 * object. The element is drawn into an offscreen canvas of the given size.
 */
export function readImage(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

/**
 * Cut a rectangle out of an image and return it as a JPEG data URL.
 * Used for the small preview of a captured sample.
 */
export function cropToDataUrl(image, box, padding = 0.2) {
  if (!image || !box) return null;
  const [x, y, width, height] = box;
  const padX = width * padding;
  const padY = height * padding;
  const left = Math.max(0, Math.floor(x - padX));
  const top = Math.max(0, Math.floor(y - padY));
  const right = Math.min(image.width, Math.ceil(x + width + padX));
  const bottom = Math.min(image.height, Math.ceil(y + height + padY));
  const cropWidth = right - left;
  const cropHeight = bottom - top;
  if (cropWidth <= 0 || cropHeight <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = cropWidth;
  canvas.height = cropHeight;
  const context = canvas.getContext('2d');
  const output = context.createImageData(cropWidth, cropHeight);

  for (let row = 0; row < cropHeight; row += 1) {
    const sourceRow = top + row;
    for (let column = 0; column < cropWidth; column += 1) {
      const sourceColumn = left + column;
      const from = (sourceRow * image.width + sourceColumn) * 4;
      const to = (row * cropWidth + column) * 4;
      output.data[to] = image.data[from];
      output.data[to + 1] = image.data[from + 1];
      output.data[to + 2] = image.data[from + 2];
      output.data[to + 3] = 255;
    }
  }
  context.putImageData(output, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.8);
}
