// CP2K 的时钟没有时区。用同一基准做日历运算，避免浏览器所在时区或夏令时改变时差。
function readTimestamp(value) {
  const parts = /^\s*(?:[:=]\s*)?(\d{4}-\d{2}-\d{2})(?:T|\s+)(\d{2}:\d{2}:\d{2})(?:\.(\d+))?[\s*]*$/.exec(value);
  if (!parts || parts[1].startsWith('0000')) return null;
  const milliseconds = (parts[3] || '').slice(0, 3).padEnd(3, '0');
  const iso = parts[1] + 'T' + parts[2] + '.' + milliseconds;
  const date = new Date(iso + 'Z');
  // Date 会自动进位 2 月 30 日、24:00:00 等非法值，须回读比对。
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== iso + 'Z') return null;
  return { iso, ms: date.getTime() };
}

export function createParser() {
  const result = { runs: [], unmatchedStarts: 0, unmatchedEnds: 0 };
  let start = null;
  let tail = '';

  function readLine(line) {
    const marker = /\bPROGRAM\s+(STARTED|ENDED)\s+AT\b/i.exec(line);
    if (!marker) return;
    const stamp = readTimestamp(line.slice(marker.index + marker[0].length));
    if (marker[1].toUpperCase() === 'STARTED') {
      // 重启或损坏的时间戳都切断前一段，防止跨作业拼接。
      if (start) result.unmatchedStarts++;
      if (!stamp) result.unmatchedStarts++;
      start = stamp;
      return;
    }
    if (start && stamp && stamp.ms >= start.ms) {
      result.runs.push({
        startedAt: start.iso,
        endedAt: stamp.iso,
        durationSeconds: (stamp.ms - start.ms) / 1000
      });
    } else {
      if (start) result.unmatchedStarts++;
      result.unmatchedEnds++;
    }
    start = null;
  }

  return {
    append(chunk) {
      const lines = (tail + chunk).split(/\r\n?|\n/);
      // 完整的 CP2K 时间标记只有一行。限制残行长度以免无换行的文件耗尽内存。
      tail = lines.pop().slice(-4096);
      for (const line of lines) readLine(line);
    },
    finish() {
      readLine(tail);
      if (start) result.unmatchedStarts++;
      return result;
    }
  };
}

export function parseCp2kText(text) {
  const parser = createParser();
  parser.append(text);
  return parser.finish();
}

/** 流式处理用户选择的本地 File 或 Blob。仅返回成对的时间和未配对计数。 */
export async function parseCp2kFile(file) {
  const parser = createParser();
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.append(decoder.decode(value, { stream: true }));
    }
    parser.append(decoder.decode());
    return parser.finish();
  } finally {
    reader.releaseLock();
  }
}
