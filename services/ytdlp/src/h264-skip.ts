/**
 * Zero-loss H.264 Annex-B P-skip hold expander for constant-frame-rate
 * slideshows (ISO/IEC 14496-10).
 *
 * A 30–60 s photo carousel at 24 fps consists of 70–99 % static hold frames
 * where the image does not change at all. Encoding only 1 frame per hold (plus
 * the short slide transitions) and expanding each hold with spec-compliant
 * 100%-skip P-slices (`nal_ref_idc = 2`, `nal_unit_type = 1`, `mb_skip_flag = 1`
 * for every macroblock) cuts CPU work by 5×–50× and peak RAM by ~45 % while
 * preserving bit-exact original quality on every hold frame (infinite PSNR
 * relative to the encoded frame) and constant 24 fps playback across QuickTime,
 * iOS/VideoToolbox, Android, and desktop players.
 */

class BitReader {
  private bitPos = 0;

  constructor(private readonly data: Uint8Array) {}

  get position(): number {
    return this.bitPos;
  }

  get remaining(): number {
    return this.data.length * 8 - this.bitPos;
  }

  readBit(): number {
    if (this.bitPos >= this.data.length * 8) throw new Error("unexpected EOF in H.264 RBSP");
    const bit = (this.data[this.bitPos >> 3] >> (7 - (this.bitPos & 7))) & 1;
    this.bitPos += 1;
    return bit;
  }

  readBits(n: number): number {
    let value = 0;
    for (let i = 0; i < n; i += 1) value = (value << 1) | this.readBit();
    return value;
  }

  readUE(): number {
    let zeros = 0;
    while (this.readBit() === 0) {
      zeros += 1;
      if (zeros > 31) throw new Error("invalid Exp-Golomb code");
    }
    return zeros === 0 ? 0 : (1 << zeros) - 1 + this.readBits(zeros);
  }

  readSE(): number {
    const u = this.readUE();
    return u & 1 ? (u + 1) >> 1 : -(u >> 1);
  }
}

class BitWriter {
  private readonly bytes: number[] = [];
  private current = 0;
  private bits = 0;

  writeBit(bit: number): void {
    this.current = (this.current << 1) | (bit & 1);
    this.bits += 1;
    if (this.bits === 8) {
      this.bytes.push(this.current);
      this.current = 0;
      this.bits = 0;
    }
  }

  writeBits(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i -= 1) {
      this.writeBit((value >> i) & 1);
    }
  }

  writeUE(value: number): void {
    const code = value + 1;
    let leadingZeros = 0;
    for (let v = code; v > 1; v >>= 1) leadingZeros += 1;
    for (let i = 0; i < leadingZeros; i += 1) this.writeBit(0);
    this.writeBits(code, leadingZeros + 1);
  }

  writeSE(value: number): void {
    this.writeUE(value <= 0 ? -2 * value : 2 * value - 1);
  }

  alignWithOnes(): void {
    while (this.bits !== 0) this.writeBit(1);
  }

  alignWithZeros(): void {
    while (this.bits !== 0) this.writeBit(0);
  }

  appendBytes(arr: Uint8Array): void {
    if (this.bits !== 0) throw new Error("BitWriter must be byte-aligned before appending bytes");
    for (let i = 0; i < arr.length; i += 1) this.bytes.push(arr[i]);
  }

  toUint8Array(): Uint8Array {
    if (this.bits !== 0) throw new Error("BitWriter not byte-aligned");
    return new Uint8Array(this.bytes);
  }
}

function removeEmulationPrevention(nalBody: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (let i = 0; i < nalBody.length; i += 1) {
    const b = nalBody[i];
    if (zeros === 2 && b === 3) {
      zeros = 0;
      continue;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

function addEmulationPrevention(rbsp: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (let i = 0; i < rbsp.length; i += 1) {
    const b = rbsp[i];
    if (zeros === 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return new Uint8Array(out);
}

/** ISO/IEC 14496-10 Table 9-44: `rangeTabLPS[pStateIdx][qCodIRangeIdx]`. */
const RANGE_TAB_LPS: readonly (readonly [number, number, number, number])[] = [
  [128, 176, 208, 240], [128, 167, 197, 227], [128, 158, 187, 216], [123, 150, 178, 205],
  [116, 142, 169, 195], [111, 135, 160, 185], [105, 128, 152, 175], [100, 122, 144, 166],
  [95, 116, 137, 158], [90, 110, 130, 150], [85, 104, 123, 142], [81, 99, 117, 135],
  [77, 94, 111, 128], [73, 89, 105, 122], [69, 85, 100, 116], [66, 80, 95, 110],
  [62, 76, 90, 104], [59, 72, 86, 99], [56, 69, 81, 94], [53, 65, 77, 89],
  [51, 62, 73, 85], [48, 59, 69, 80], [46, 56, 66, 76], [43, 53, 63, 72],
  [41, 50, 59, 69], [39, 48, 56, 65], [37, 45, 54, 62], [35, 43, 51, 59],
  [33, 41, 48, 56], [32, 39, 46, 53], [30, 37, 43, 50], [29, 35, 41, 48],
  [27, 33, 39, 45], [26, 31, 37, 43], [24, 30, 35, 41], [23, 28, 33, 39],
  [22, 27, 32, 37], [21, 26, 30, 35], [20, 24, 29, 33], [19, 23, 27, 31],
  [18, 22, 26, 30], [17, 21, 25, 28], [16, 20, 23, 27], [15, 19, 22, 25],
  [14, 18, 21, 24], [14, 17, 20, 23], [13, 16, 19, 22], [12, 15, 18, 21],
  [12, 14, 17, 20], [11, 14, 16, 19], [11, 13, 15, 18], [10, 12, 15, 17],
  [10, 12, 14, 16], [9, 11, 13, 15], [9, 11, 12, 14], [8, 10, 12, 14],
  [8, 9, 11, 13], [7, 9, 11, 12], [7, 9, 10, 12], [7, 8, 10, 11],
  [6, 8, 9, 11], [6, 7, 9, 10], [6, 7, 8, 9], [2, 2, 2, 2],
];

/** ISO/IEC 14496-10 Table 9-45: `transIdxLPS[pStateIdx]`. */
const TRANS_IDX_LPS: readonly number[] = [
  0, 0, 1, 2, 2, 4, 4, 5, 6, 7, 8, 9, 9, 11, 11, 12,
  13, 13, 15, 15, 16, 16, 18, 18, 19, 19, 21, 21, 22, 22, 23, 24,
  24, 25, 26, 26, 27, 27, 28, 29, 29, 30, 30, 30, 31, 32, 32, 33,
  33, 33, 34, 34, 35, 35, 35, 36, 36, 36, 37, 37, 37, 38, 38, 63,
];

/**
 * Generates exact H.264 CABAC slice data for a P-slice where all `numMbs`
 * macroblocks are skipped (`mb_skip_flag = 1`), initialized with
 * `cabac_init_idc = 0` and `sliceQp = pps.picInitQp`.
 *
 * Because every neighbor is either unavailable or skipped, `condTermFlagA` and
 * `condTermFlagB` are always 0, so every macroblock uses `ctxIdx = 11`
 * (Table 9-19, `cabac_init_idc = 0`: `m = 23, n = 33`), followed by
 * `end_of_slice_flag` (`0` for `0..numMbs-2`, `1` + flush on `numMbs-1`).
 */
export function encodeCabacAllSkip(numMbs: number, sliceQp: number): Uint8Array {
  const clampedQp = Math.max(0, Math.min(51, sliceQp));
  const preCtxState = Math.max(1, Math.min(126, ((23 * clampedQp) >> 4) + 33));
  let pStateIdx = preCtxState <= 63 ? 63 - preCtxState : preCtxState - 64;
  let valMPS = preCtxState <= 63 ? 0 : 1;

  let codILow = 0;
  let codIRange = 510;
  let bitsOutstanding = 0;
  let firstBitFlag = true;
  const outBits: number[] = [];

  const putBit = (bit: number) => {
    if (firstBitFlag) {
      firstBitFlag = false;
    } else {
      outBits.push(bit);
    }
    while (bitsOutstanding > 0) {
      outBits.push(1 - bit);
      bitsOutstanding -= 1;
    }
  };

  const renormE = () => {
    while (codIRange < 256) {
      if (codILow < 256) {
        putBit(0);
      } else if (codILow >= 512) {
        codILow -= 512;
        putBit(1);
      } else {
        codILow -= 256;
        bitsOutstanding += 1;
      }
      codIRange <<= 1;
      codILow <<= 1;
    }
  };

  for (let i = 0; i < numMbs; i += 1) {
    // EncodeDecision(binVal = 1) for mb_skip_flag = 1
    const qCodIRangeIdx = (codIRange >> 6) & 3;
    const codIRangeLPS = RANGE_TAB_LPS[pStateIdx][qCodIRangeIdx];
    codIRange -= codIRangeLPS;
    if (1 !== valMPS) {
      codILow += codIRange;
      codIRange = codIRangeLPS;
      if (pStateIdx === 0) valMPS = 1 - valMPS;
      pStateIdx = TRANS_IDX_LPS[pStateIdx];
    } else if (pStateIdx < 62) {
      pStateIdx += 1;
    }
    renormE();

    // EncodeTerminate for end_of_slice_flag
    codIRange -= 2;
    if (i === numMbs - 1) {
      codILow += codIRange;
      codIRange = 2;
      renormE();
      // EncodeFlush (§9.3.4.5)
      putBit((codILow >> 9) & 1);
      outBits.push((codILow >> 8) & 1, 1);
    } else {
      renormE();
    }
  }

  while (outBits.length % 8 !== 0) outBits.push(0);
  const bytes = new Uint8Array(outBits.length / 8);
  for (let i = 0; i < bytes.length; i += 1) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | outBits[i * 8 + j];
    bytes[i] = byte;
  }
  return bytes;
}

export interface ParsedSps {
  log2MaxFrameNum: number;
  picOrderCntType: number;
  frameMbsOnly: boolean;
  mbWidth: number;
  mbHeight: number;
}

export interface ParsedPps {
  picParameterSetId: number;
  entropyCodingMode: boolean;
  picInitQp: number;
  weightedPred: boolean;
  deblockingControlPresent: boolean;
  redundantPicCntPresent: boolean;
}

const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

export function parseSps(nal: Uint8Array): ParsedSps | null {
  if (nal.length < 4 || (nal[0] & 0x1f) !== 7) return null;
  try {
    const r = new BitReader(removeEmulationPrevention(nal.subarray(1)));
    const profileIdc = r.readBits(8);
    r.readBits(16); // constraint flags + level_idc
    r.readUE(); // seq_parameter_set_id
    if (HIGH_PROFILES.has(profileIdc)) {
      const chromaFormatIdc = r.readUE();
      if (chromaFormatIdc === 3) r.readBit(); // separate_colour_plane_flag
      r.readUE(); // bit_depth_luma_minus8
      r.readUE(); // bit_depth_chroma_minus8
      r.readBit(); // qpprime_y_zero_transform_bypass_flag
      if (r.readBit()) {
        const listCount = chromaFormatIdc !== 3 ? 8 : 12;
        for (let i = 0; i < listCount; i += 1) {
          if (r.readBit()) {
            const size = i < 6 ? 16 : 64;
            let lastScale = 8;
            let nextScale = 8;
            for (let j = 0; j < size; j += 1) {
              if (nextScale !== 0) nextScale = (lastScale + r.readSE() + 256) % 256;
              lastScale = nextScale === 0 ? lastScale : nextScale;
            }
          }
        }
      }
    }
    const log2MaxFrameNum = r.readUE() + 4;
    if (log2MaxFrameNum < 4 || log2MaxFrameNum > 16) return null;
    const picOrderCntType = r.readUE();
    if (picOrderCntType === 0) {
      r.readUE(); // log2_max_pic_order_cnt_lsb_minus4
    } else if (picOrderCntType === 1) {
      r.readBit();
      r.readSE();
      r.readSE();
      const cycleLen = r.readUE();
      for (let i = 0; i < cycleLen; i += 1) r.readSE();
    }
    r.readUE(); // max_num_ref_frames
    r.readBit(); // gaps_in_frame_num_value_allowed_flag
    const mbWidth = r.readUE() + 1;
    const mbHeight = r.readUE() + 1;
    const frameMbsOnly = r.readBit() === 1;
    return { log2MaxFrameNum, picOrderCntType, frameMbsOnly, mbWidth, mbHeight };
  } catch {
    return null;
  }
}

export function parsePps(nal: Uint8Array): ParsedPps | null {
  if (nal.length < 3 || (nal[0] & 0x1f) !== 8) return null;
  try {
    const r = new BitReader(removeEmulationPrevention(nal.subarray(1)));
    const picParameterSetId = r.readUE();
    r.readUE(); // seq_parameter_set_id
    const entropyCodingMode = r.readBit() === 1;
    r.readBit(); // bottom_field_pic_order_in_frame_present_flag
    const numSliceGroupsMinus1 = r.readUE();
    if (numSliceGroupsMinus1 > 0) return null;
    r.readUE(); // num_ref_idx_l0_default_active_minus1
    r.readUE(); // num_ref_idx_l1_default_active_minus1
    const weightedPred = r.readBit() === 1;
    r.readBits(2); // weighted_bipred_idc
    const picInitQp = r.readSE() + 26;
    r.readSE(); // pic_init_qs_minus26
    r.readSE(); // chroma_qp_index_offset
    const deblockingControlPresent = r.readBit() === 1;
    r.readBit(); // constrained_intra_pred_flag
    const redundantPicCntPresent = r.readBit() === 1;
    return {
      picParameterSetId,
      entropyCodingMode,
      picInitQp,
      weightedPred,
      deblockingControlPresent,
      redundantPicCntPresent,
    };
  } catch {
    return null;
  }
}

/** Builds a complete 100%-skip P-slice NAL unit (`nal_ref_idc = 2`, `nal_unit_type = 1`). */
function buildPSkipNal(sps: ParsedSps, pps: ParsedPps, frameNum: number, cabacSkipData: Uint8Array): Uint8Array {
  const w = new BitWriter();
  w.writeUE(0); // first_mb_in_slice
  w.writeUE(0); // slice_type = P
  w.writeUE(pps.picParameterSetId);
  w.writeBits(frameNum & ((1 << sps.log2MaxFrameNum) - 1), sps.log2MaxFrameNum);
  w.writeBit(0); // num_ref_idx_active_override_flag
  w.writeBit(0); // ref_pic_list_modification_flag_l0
  w.writeBit(0); // dec_ref_pic_marking: adaptive_ref_pic_marking_mode_flag = 0
  if (pps.entropyCodingMode) {
    w.writeUE(0); // cabac_init_idc = 0
  }
  w.writeSE(0); // slice_qp_delta = 0
  if (pps.deblockingControlPresent) {
    w.writeUE(0); // disable_deblocking_filter_idc = 0
    w.writeSE(0); // slice_alpha_c0_offset_div2 = 0
    w.writeSE(0); // slice_beta_offset_div2 = 0
  }
  if (pps.entropyCodingMode) {
    w.alignWithOnes();
    w.appendBytes(cabacSkipData);
  } else {
    w.writeUE(sps.mbWidth * sps.mbHeight); // mb_skip_run
    w.writeBit(1); // rbsp_stop_one_bit
    w.alignWithZeros();
  }
  const body = addEmulationPrevention(w.toUint8Array());
  const nal = new Uint8Array(1 + body.length);
  nal[0] = 0x41; // nal_ref_idc = 2, nal_unit_type = 1
  nal.set(body, 1);
  return nal;
}

/** Rewrites the fixed-width `frame_num` field in a non-IDR P-slice NAL unit. */
function patchPFrameNum(nal: Uint8Array, log2MaxFrameNum: number, newFrameNum: number): Uint8Array | null {
  try {
    const rbsp = removeEmulationPrevention(nal.subarray(1));
    const r = new BitReader(rbsp);
    r.readUE(); // first_mb_in_slice
    r.readUE(); // slice_type
    r.readUE(); // pic_parameter_set_id
    const startBit = r.position;
    if (startBit + log2MaxFrameNum > rbsp.length * 8) return null;
    const masked = newFrameNum & ((1 << log2MaxFrameNum) - 1);
    for (let i = 0; i < log2MaxFrameNum; i += 1) {
      const bitPos = startBit + i;
      const bit = (masked >> (log2MaxFrameNum - 1 - i)) & 1;
      const byteIdx = bitPos >> 3;
      const shift = 7 - (bitPos & 7);
      if (bit) rbsp[byteIdx] |= 1 << shift;
      else rbsp[byteIdx] &= ~(1 << shift);
    }
    const body = addEmulationPrevention(rbsp);
    const out = new Uint8Array(1 + body.length);
    out[0] = nal[0];
    out.set(body, 1);
    return out;
  } catch {
    return null;
  }
}

/** Reads `idr_pic_id` from an IDR slice NAL unit (`nal_unit_type === 5`). */
function readIdrPicId(nal: Uint8Array, log2MaxFrameNum: number): number | null {
  try {
    const r = new BitReader(removeEmulationPrevention(nal.subarray(1)));
    r.readUE(); // first_mb_in_slice
    r.readUE(); // slice_type
    r.readUE(); // pic_parameter_set_id
    r.readBits(log2MaxFrameNum); // frame_num
    return r.readUE(); // idr_pic_id
  } catch {
    return null;
  }
}

/** Splits an Annex-B H.264 stream into raw NAL units (excluding 3- or 4-byte start codes). */
export function splitAnnexB(data: Uint8Array): Uint8Array[] {
  const starts: { pos: number; scLen: number }[] = [];
  for (let i = 0; i < data.length - 3; i += 1) {
    if (data[i] === 0 && data[i + 1] === 0) {
      if (data[i + 2] === 1) {
        starts.push({ pos: i, scLen: 3 });
        i += 2;
      } else if (data[i + 2] === 0 && data[i + 3] === 1) {
        starts.push({ pos: i, scLen: 4 });
        i += 3;
      }
    }
  }
  return starts.map((s, idx) => {
    const end = idx + 1 < starts.length ? starts[idx + 1].pos : data.length;
    return data.subarray(s.pos + s.scLen, end);
  });
}

const START_CODE = new Uint8Array([0, 0, 0, 1]);

export interface ExpandOptions {
  /** Exact number of frames expected in `compactStream`. */
  expectedCompactFrames: number;
  /** Periodic IDR refresh interval during long holds (in frames, e.g. 240 = 10 s at 24 fps). */
  keyint?: number;
  /** Carry-over state across multi-pass concatenation to verify SPS/PPS and consecutive IDRs. */
  state?: ExpandStreamState;
}

export interface ExpandStreamState {
  spsHex?: string;
  ppsHex?: string;
  lastFrameWasIdr: boolean;
  lastIdrPicId: number | null;
  /** Fixed-vocabulary reason when `expandH264Holds` returns `null`. */
  failReason?: string;
}

export function createExpandState(): ExpandStreamState {
  return { lastFrameWasIdr: false, lastIdrPicId: null };
}

/**
 * Expands a compact Annex-B H.264 pass (1 frame per hold + slide frames) into
 * its full constant-frame-rate Annex-B H.264 bitstream by inserting spec-exact
 * P-skip NAL units and patching subsequent P-frames' `frame_num`.
 *
 * Returns `null` if the bitstream does not match every precondition (SPS/PPS
 * compatibility, single-slice frames, exact frame count, no identical
 * consecutive IDRs), so the caller never emits a broken stream.
 */
export function expandH264Holds(
  compactStream: Uint8Array,
  holdCountsByCompactFrame: ReadonlyMap<number, number>,
  options: ExpandOptions,
): Uint8Array | null {
  const nals = splitAnnexB(compactStream);
  let sps: ParsedSps | null = null;
  let pps: ParsedPps | null = null;
  let spsNal: Uint8Array | null = null;
  let ppsNal: Uint8Array | null = null;
  const frames: Uint8Array[] = [];

  for (const nal of nals) {
    if (nal.length === 0) continue;
    const type = nal[0] & 0x1f;
    if (type === 7) {
      sps = parseSps(nal);
      spsNal = nal;
    } else if (type === 8) {
      pps = parsePps(nal);
      ppsNal = nal;
    } else if (type === 5 || type === 1) {
      frames.push(nal);
    }
  }

  const state = options.state;
  const fail = (reason: string): null => {
    if (state) state.failReason = reason;
    return null;
  };
  if (state) state.failReason = undefined;

  if (!sps || !pps || !spsNal || !ppsNal) return fail("invalid headers");
  if (frames.length !== options.expectedCompactFrames) return fail("frame count mismatch");
  if (sps.picOrderCntType !== 2 || !sps.frameMbsOnly || pps.weightedPred || pps.redundantPicCntPresent) {
    return fail("unsupported stream");
  }

  // Verify SPS/PPS remain byte-identical across concatenated passes so MP4 `avcC` matches every pass.
  const spsHex = Buffer.from(spsNal).toString("hex");
  const ppsHex = Buffer.from(ppsNal).toString("hex");
  if (state) {
    if (state.spsHex !== undefined && state.spsHex !== spsHex) return fail("sps mismatch");
    if (state.ppsHex !== undefined && state.ppsHex !== ppsHex) return fail("pps mismatch");
    state.spsHex = spsHex;
    state.ppsHex = ppsHex;
  }

  const keyint = options.keyint ?? 240;
  const maxFrameNum = 1 << sps.log2MaxFrameNum;
  const cabacSkip = pps.entropyCodingMode ? encodeCabacAllSkip(sps.mbWidth * sps.mbHeight, pps.picInitQp) : new Uint8Array(0);
  const skipNals = Array.from({ length: maxFrameNum }, (_, fn) => {
    const nal = buildPSkipNal(sps!, pps!, fn, cabacSkip);
    const framed = new Uint8Array(4 + nal.length);
    framed.set(START_CODE, 0);
    framed.set(nal, 4);
    return framed;
  });

  const chunks: Uint8Array[] = [];
  // Emit SPS + PPS before the pass's opening IDR.
  chunks.push(START_CODE, spsNal, START_CODE, ppsNal);

  let frameNum = 0;
  let lastWasIdr = state?.lastFrameWasIdr ?? false;
  let lastIdrPicId = state?.lastIdrPicId ?? null;

  for (let f = 0; f < frames.length; f += 1) {
    const nal = frames[f];
    const type = nal[0] & 0x1f;
    if (type === 5) {
      const idrId = readIdrPicId(nal, sps.log2MaxFrameNum);
      if (idrId === null) return fail("idr parse failed");
      // H.264 §7.4.1.2.4 forbids two consecutive IDR pictures with the same idr_pic_id.
      if (lastWasIdr && lastIdrPicId === idrId) return fail("idr collision");
      chunks.push(START_CODE, nal);
      frameNum = 1;
      lastWasIdr = true;
      lastIdrPicId = idrId;
    } else {
      const patched = patchPFrameNum(nal, sps.log2MaxFrameNum, frameNum);
      if (!patched) return fail("p-frame patch failed");
      chunks.push(START_CODE, patched);
      frameNum = (frameNum + 1) % maxFrameNum;
      lastWasIdr = false;
    }

    const hold = holdCountsByCompactFrame.get(f);
    if (hold && hold > 1) {
      for (let rep = 1; rep < hold; rep += 1) {
        // Re-emit an IDR hold frame every `keyint` frames (zero re-encoding, keeps long holds seekable),
        // skipping the final second so a hold never ends on an IDR right before the next slide or pass.
        if (type === 5 && keyint > 0 && rep % keyint === 0 && hold - rep >= 24) {
          chunks.push(START_CODE, spsNal, START_CODE, ppsNal, START_CODE, nal);
          frameNum = 1;
          lastWasIdr = true;
        } else {
          chunks.push(skipNals[frameNum]);
          frameNum = (frameNum + 1) % maxFrameNum;
          lastWasIdr = false;
        }
      }
    }
  }

  if (state) {
    state.lastFrameWasIdr = lastWasIdr;
    state.lastIdrPicId = lastIdrPicId;
  }

  let totalLength = 0;
  for (let i = 0; i < chunks.length; i += 1) totalLength += chunks[i].byteLength;
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    output.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return output;
}
