// lib/delays.js - Simplified Cumulative Delay Engine & Live Preview (Phase 6)

/**
 * Samples a random uniform value between min and max rounded to specified decimal places.
 * 
 * @param {number} min 
 * @param {number} max 
 * @param {number} decimals Default 1
 * @returns {number}
 */
export function sampleRandomUniform(min, max, decimals = 1) {
  const low = Math.min(Number(min) || 0, Number(max) || 0);
  const high = Math.max(Number(min) || 0, Number(max) || 0);
  if (low === high) return low;
  const factor = Math.pow(10, decimals);
  const val = Math.random() * (high - low) + low;
  return Math.round(val * factor) / factor;
}

/**
 * Calculates the next cumulative wait time after a post.
 * 
 * Formula:
 * wait_1 = baseDelaySec (the wait after the 1st post)
 * wait_(k+1) = wait_k + random(addMinSec, addMaxSec)
 * 
 * @param {number|null} previousWaitSec The wait used in the previous step (or null if first post)
 * @param {number} baseDelaySec Base delay (default 90)
 * @param {number} addMinSec Minimum random addition (default 1)
 * @param {number} addMaxSec Maximum random addition (default 10)
 * @returns {{ waitSec: number, randomAdded: number }}
 */
export function calculateNextCumulativeWait(previousWaitSec, baseDelaySec = 90, addMinSec = 1, addMaxSec = 10, cumulativeEnabled = true) {
  const base = Math.max(1, Number(baseDelaySec) || 90);
  const min = Math.max(0, Number(addMinSec) || 0);
  const max = Math.max(min, Number(addMaxSec) || min);

  if (cumulativeEnabled === false) {
    // Fixed wait mode: always wait the exact baseDelaySec without increasing
    return {
      waitSec: base,
      randomAdded: 0
    };
  }

  if (previousWaitSec === null || previousWaitSec === undefined || previousWaitSec <= 0) {
    // Post 1 finished -> wait_1 = baseDelaySec
    return {
      waitSec: base,
      randomAdded: 0
    };
  }

  // Next post -> wait_(k+1) = wait_k + random(addMinSec, addMaxSec)
  const randomAdded = sampleRandomUniform(min, max, 1);
  const waitSec = Math.round((Number(previousWaitSec) + randomAdded) * 10) / 10;

  return {
    waitSec,
    randomAdded
  };
}

/**
 * Generates a live sample sequence of the first N waits and estimated total time for selected groups.
 * 
 * @param {number} baseDelaySec 
 * @param {number} addMinSec 
 * @param {number} addMaxSec 
 * @param {number} sampleCount Default 8
 * @param {number} totalGroups Total groups selected (to calculate total estimated time)
 * @param {boolean} cumulativeEnabled Whether cumulative addition is enabled
 * @returns {{
 *   sampleWaits: number[],
 *   avgAdd: number,
 *   estimatedTotalSec: number,
 *   estimatedTotalFormatted: string
 * }}
 */
export function generateDelayPreview(baseDelaySec = 90, addMinSec = 1, addMaxSec = 10, sampleCount = 8, totalGroups = 0, cumulativeEnabled = true) {
  const base = Math.max(1, Number(baseDelaySec) || 90);
  const min = Math.max(0, Number(addMinSec) || 0);
  const max = Math.max(min, Number(addMaxSec) || min);
  const isCumulative = cumulativeEnabled !== false;
  const avgAdd = isCumulative ? (Math.round(((min + max) / 2) * 10) / 10) : 0;

  // 1. Generate sample of first N waits (re-rollable with NEW random numbers every time)
  const sampleWaits = [];
  let currentWait = base;
  sampleWaits.push(currentWait);

  for (let i = 1; i < sampleCount; i++) {
    if (!isCumulative) {
      sampleWaits.push(base);
    } else {
      const rand = sampleRandomUniform(min, max, 1);
      currentWait = Math.round((currentWait + rand) * 10) / 10;
      sampleWaits.push(currentWait);
    }
  }

  // 2. Estimated total time for totalGroups
  const count = Math.max(0, Number(totalGroups) || 0);
  let estimatedTotalSec = 0;

  if (count > 1) {
    const steps = count - 1;
    if (!isCumulative) {
      estimatedTotalSec = Math.round(steps * base);
    } else {
      const arithmeticSum = (steps - 1) * steps / 2;
      estimatedTotalSec = Math.round(steps * base + avgAdd * arithmeticSum);
    }
  }

  return {
    sampleWaits,
    avgAdd,
    estimatedTotalSec,
    estimatedTotalFormatted: formatDurationArabic(estimatedTotalSec)
  };
}

/**
 * Calculates estimated total wait time in seconds for a given number of groups.
 * 
 * @param {number} totalGroups 
 * @param {number} baseDelaySec 
 * @param {number} addMinSec 
 * @param {number} addMaxSec 
 * @param {boolean} cumulativeEnabled
 * @returns {number} Seconds
 */
export function calculateTotalEstimatedTime(totalGroups, baseDelaySec = 90, addMinSec = 1, addMaxSec = 10, cumulativeEnabled = true) {
  const preview = generateDelayPreview(baseDelaySec, addMinSec, addMaxSec, 1, totalGroups, cumulativeEnabled);
  return preview.estimatedTotalSec;
}

/**
 * Formats a duration in seconds into a natural Arabic string.
 * 
 * @param {number} seconds 
 * @returns {string}
 */
export function formatDurationArabic(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total === 0) return "فوري (بدون انتظار)";
  if (total < 60) return `${total} ثانية`;

  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const parts = [];
  if (hours > 0) {
    if (hours === 1) parts.push("ساعة واحدة");
    else if (hours === 2) parts.push("ساعتان");
    else if (hours >= 3 && hours <= 10) parts.push(`${hours} ساعات`);
    else parts.push(`${hours} ساعة`);
  }

  if (minutes > 0) {
    if (minutes === 1) parts.push("دقيقة واحدة");
    else if (minutes === 2) parts.push("دقيقتان");
    else if (minutes >= 3 && minutes <= 10) parts.push(`${minutes} دقائق`);
    else parts.push(`${minutes} دقيقة`);
  }

  if (secs > 0 && hours === 0) {
    parts.push(`${secs} ثانية`);
  }

  return parts.join(" و ");
}

/**
 * Simple Promise sleep helper.
 * 
 * @param {number} ms 
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}
