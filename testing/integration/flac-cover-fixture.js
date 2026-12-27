/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function uint32LittleEndian(value) {
  return uint32(value).reverse();
}

function flacBlock({ body, last = false, type }) {
  const header = uint32(body.length);
  header[0] = type + (last ? 0x80 : 0);
  return Buffer.concat([header, body]);
}

function flacTags(tags) {
  const comments = Object.entries(tags).map(([name, value]) => Buffer.from(`${name}=${value}`));
  return Buffer.concat([
    uint32LittleEndian(0), uint32LittleEndian(comments.length),
    ...comments.flatMap((comment) => [uint32LittleEndian(comment.length), comment]),
  ]);
}

function flacPicture(cover) {
  const mimeType = Buffer.from('image/png');
  return Buffer.concat([
    uint32(3), uint32(mimeType.length), mimeType, uint32(0), uint32(1), uint32(1), uint32(24), uint32(0),
    uint32(cover.length), cover,
  ]);
}

/** The headers of a FLAC file: one second of 16-bit stereo at 44.1 kHz, with tags and, unless null, a PNG front cover. */
export function flacWithCover(cover, tags = {}) {
  const streamInfo = Buffer.concat([
    Buffer.from([0x10, 0x00, 0x10, 0x00, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0]), uint32(44_100), Buffer.alloc(16),
  ]);
  return Buffer.concat([
    Buffer.from('fLaC'), flacBlock({ body: streamInfo, type: 0 }), flacBlock({ body: flacTags(tags), last: !cover, type: 4 }),
    ...(cover ? [flacBlock({ body: flacPicture(cover), last: true, type: 6 })] : []),
  ]);
}
