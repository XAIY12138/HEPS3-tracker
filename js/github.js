import { validateData, inheritsCellClaim } from './model.js?v=5';

const CONFIG = 'data/config.json';
const isSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// 第一批沿用旧文件。批号只允许正整数，文件名不接受用户提供的路径。
function batchPath(batch) {
  if (!Number.isSafeInteger(batch) || batch < 1) throw new Error('批次编号必须为正整数。');
  return batch === 1 ? 'data/compositions.json' : `data/compositions-${batch}.json`;
}

function encode(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(binary);
}

function same(a, b) {
  if (a === b) return true;
  if (!(isRecord(a) && isRecord(b)) && !(Array.isArray(a) && Array.isArray(b))) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
}

// 历史条目只追加。两人都可能在离线草稿中截掉了最早的一条，合并后重新截取。
function mergeHistory(local, remote, path) {
  const events = new Map();
  for (const event of [...(local ?? []), ...(remote ?? [])]) {
    if (events.has(event.id) && !same(events.get(event.id), event)) {
      throw new Error(`${path} 存在内容不一致的同编号历史记录，未提交。请重新加载后核对。`);
    }
    events.set(event.id, event);
  }
  return [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-50);
}

// 自动生成的修改人和时间不算业务编辑。新旧记录中缺省、空白的负责人均指未认领。
function stageFields({ updatedAt, updatedBy, owner, ...fields }) {
  return { ...fields, owner: owner || '' };
}

// 缺失键用 undefined 表示。仅一方删除时，如果另一方编辑了该项则报告冲突。
function mergeFields(base, local, remote, path, kind) {
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  if (kind === 'row') {
    if (!local) throw new Error(`${path} 的记录已变更，未删除。请刷新并核对最新内容。`);
    if (!remote) throw new Error(`${path} 已被删除，不能同时修改。请保留草稿后刷新。`);
    // 旧版仍可变更晶胞认领。它会改变新版看到的 D3 负责人，不能当作两个独立阶段合并。
    if (!same(base.stages.d3bj_600Ry, local.stages.d3bj_600Ry) &&
        (inheritsCellClaim(base.stages) || inheritsCellClaim(remote.stages)) &&
        !same(base.stages.cell_fixC, remote.stages.cell_fixC)) {
      throw new Error(`${path} 沿用的认领记录已变更，未提交。请刷新并核对负责人。`);
    }
    // 同一编号可在删除后重新使用。网页和集群导入均会产生新的创建事件。
    const created = remote.history?.find(e => /^(?:添加任务(?: \/ |$)|从 VASP 导入组分$)/.test(e.action));
    if (created && !base.history?.some(e => e.id === created.id)) {
      throw new Error(`${path} 已被重新添加，不能将旧草稿合并到新任务。请保留草稿后刷新。`);
    }
  }
  // 即使两人的认领内容逐字相同，也必须先核对负责人。
  if (kind === 'stage') {
    const [b, l, r] = [base, local, remote].map(stageFields);
    if ((l.owner !== b.owner && !same(r, b)) || (r.owner !== b.owner && !same(l, b))) {
      throw new Error(`${path} 负责人变更与另一项操作冲突，未提交。请重新加载并核对认领情况。`);
    }
  }
  if (kind !== 'row' && kind !== 'stages' && same(local, remote)) return remote;
  if ([base, local, remote].every(isRecord)) {
    const result = [];
    const audited = kind === 'row' || kind === 'stage' || kind === 'metadata';
    const stamp = item => item.updatedAt ? Date.parse(item.updatedAt) : -Infinity;
    const latest = audited && stamp(local) > stamp(remote) ? local : remote;
    for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const [b, l, r] = [base, local, remote].map(o => Object.hasOwn(o, key) ? o[key] : undefined);
      let value;
      if (audited && (key === 'updatedAt' || key === 'updatedBy')) {
        value = latest[key];
      } else if (kind === 'row' && key === 'history') {
        value = mergeHistory(l, r, path);
      } else if (kind === 'stage' && key === 'owner') {
        value = (l || '') === (b || '') ? r : l;
      } else {
        const child = kind === 'stages' ? 'stage' : kind === 'row' && key === 'stages' ? 'stages' : undefined;
        value = mergeFields(b, l, r, `${path}.${key}`, child);
      }
      if (value !== undefined) result.push([key, value]);
    }
    return Object.fromEntries(result);
  }
  throw new Error(`${path} 已被同时修改，未提交。请先保留本地改动，重新加载后核对。`);
}

function mergeData(base, local, remote) {
  const index = ({ compositions, ...metadata }) =>
    [metadata, new Map(compositions.map(row => [row.id, row]))];
  const [[bMeta, b], [lMeta, l], [rMeta, r]] = [base, local, remote].map(index);
  const compositions = [];
  for (const id of new Set([...r.keys(), ...l.keys()])) {
    if (!b.has(id) && l.has(id) && r.has(id)) {
      throw new Error(`组分 [${id}] 已被同时新增，未提交。请重新加载并核对编号。`);
    }
    const row = mergeFields(b.get(id), l.get(id), r.get(id), `组分 [${id}]`, 'row');
    if (row !== undefined) compositions.push(row);
  }
  return { ...mergeFields(bMeta, lMeta, rMeta, '数据文件', 'metadata'), compositions };
}

class ApiError extends Error {
  constructor(status) {
    const reason = {
      401: '令牌无效或已过期。',
      403: '权限不足或请求过于频繁，请检查令牌权限，稍后重试。',
      404: '找不到私有仓库或数据文件，请检查仓库名、文件路径和令牌权限。',
      409: '数据仍在变更，请重新加载后核对。',
      422: '提交未通过，请检查分支规则和数据文件。',
    }[status];
    super(reason || `GitHub 请求失败（HTTP ${status}）。`);
    this.status = status;
  }
}

export class GitHubStore {
  #repo;
  #token;
  #batch;
  #batches = [1];
  #path;
  #expectedRepo;
  #state;
  #busy = false;
  #polling = false;
  #abort = new AbortController();

  constructor(repo, token, batch = 1) {
    const pattern = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}\/[a-z\d._-]{1,100}$/i;
    if (typeof repo !== 'string' || !pattern.test(repo) || /\/(?:\.|\.\.)$|\.git$/i.test(repo)) {
      throw new Error('仓库名须为 owner/repo 格式。');
    }
    if (typeof token !== 'string' || !/^[!-~]+$/.test(token)) throw new Error('请填写有效的访问令牌。');
    this.#repo = repo;
    this.#token = token;
    this.#path = batchPath(batch);
    this.#batch = batch;
  }

  get batch() { return this.#batch; }
  get batches() { return [...this.#batches]; }

  // 各批独立持有基线和取消信号，旧批次的轮询、保存或退出均不影响新实例。
  async openBatch(number) {
    if (!this.#token) throw new Error('已断开连接，请重新登录。');
    batchPath(number);
    const client = new GitHubStore(this.#repo, this.#token, number);
    client.#expectedRepo = this.#state?.repo ?? this.#expectedRepo;
    return client;
  }

  clear() {
    this.#abort.abort();
    this.#token = '';
    this.#state = undefined;
  }

  async #request(endpoint, body) {
    if (!this.#token) throw new Error('已断开连接，请重新登录。');
    const accept = endpoint.startsWith('/contents/') && !body
      ? 'application/vnd.github.object+json' : 'application/vnd.github+json';
    const headers = { Accept: accept, Authorization: `Bearer ${this.#token}` };
    if (body) headers['Content-Type'] = 'application/json';
    try {
      const path = endpoint === '/user' ? '/user' : `/repos/${this.#repo}${endpoint}`;
      const response = await fetch(`https://api.github.com${path}`, {
        method: body ? 'PUT' : 'GET', headers, body: body && JSON.stringify(body),
        redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: this.#abort.signal,
      });
      if (!response.ok) throw new ApiError(response.status);
      const result = await response.json();
      if (this.#token) return result;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // 远端响应、网络异常都可能含敏感内容，不转发原文。
      if (this.#token) throw new Error('无法确认 GitHub 请求结果，请检查网络并重新加载数据。');
    }
    throw new Error('已断开连接，请重新登录。');
  }

  async #repository(expected = this.#state?.repo ?? this.#expectedRepo) {
    const repo = await this.#request('');
    if (repo?.private !== true || repo.visibility !== 'private' ||
        repo.full_name?.toLowerCase() !== this.#repo.toLowerCase() || !repo.default_branch || !repo.id) {
      throw new Error('仅允许连接已确认的私有数据仓库。');
    }
    if (expected && (repo.id !== expected.id || repo.default_branch !== expected.branch)) {
      throw new Error('仓库或默认分支发生变化，请重新加载。');
    }
    return { id: repo.id, branch: repo.default_branch, writable: repo.permissions?.push === true };
  }

  async identity() {
    const repo = await this.#repository(this.#state?.repo);
    const user = await this.#request('/user');
    if (typeof user?.login !== 'string' || !user.login.trim()) throw new Error('无法确认 GitHub 账号。');
    // 仓库写权限只是前置条件，令牌的 Contents 授权和分支规则仍由 GitHub 在提交时检查。
    return { login: user.login, writable: repo.writable };
  }

  async #directory(repo) {
    const dir = await this.#request(`/contents/data?ref=${encodeURIComponent(repo.branch)}`);
    const entries = Array.isArray(dir) ? dir : dir?.entries;
    if (!Array.isArray(entries)) throw new Error('无法读取批次目录。');
    const batches = new Set([1]);
    for (const entry of entries) {
      if (entry?.type !== 'file') continue;
      const match = /^compositions-([1-9]\d*)\.json$/.exec(entry.name);
      if (match && Number.isSafeInteger(Number(match[1])) && Number(match[1]) > 1) {
        batches.add(Number(match[1]));
      }
    }
    this.#batches = [...batches].sort((a, b) => a - b);
    return entries;
  }

  async listBatches() {
    await this.#directory(await this.#repository());
    return this.batches;
  }

  // 工坊预设可省略，只有用户打开工坊时才读。仓库本身无法访问时仍报告错误。
  async workshopPresets() {
    const repo = await this.#repository();
    try {
      return (await this.#read('data/workshop.json', repo.branch)).value;
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }

  async createBatch(number) {
    const path = batchPath(number);
    if (number === 1) throw new Error('第一批已保留，不能重复创建。');
    if (this.#busy) throw new Error('正在读写数据，请稍后重试。');
    this.#busy = true;
    try {
      const repo = await this.#repository();
      if (!repo.writable) throw new Error('仓库只读或未确认写权限，无法创建批次。');
      // 创建请求不带 sha。若两人同时建同一批，不能改用更新请求覆盖对方。
      const result = await this.#request(`/contents/${path}`, {
        message: `create batch ${number}`, branch: repo.branch,
        content: encode({ version: 1, compositions: [] }),
      });
      if (!isSha(result?.content?.sha)) throw new Error('无法确认新批次，请刷新后核对。');
    } catch (error) {
      if ([409, 422].includes(error.status)) throw new Error('批次可能已存在或提交受限，请刷新批次列表后核对。');
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  async #read(path, branch) {
    const file = await this.#request(`/contents/${path}?ref=${encodeURIComponent(branch)}`);
    if (file?.type !== 'file' || !isSha(file.sha)) throw new Error(`无法确认 ${path} 的版本。`);
    return this.#decode(path, file.sha, file);
  }

  async #decode(path, sha, file) {
    // Contents API 对较大文件可能仅给出元数据。按已确认的 SHA 读取同一版本。
    const blob = !file || file.encoding === 'none' ? await this.#request(`/git/blobs/${sha}`) : file;
    if (blob?.encoding !== 'base64' || blob.sha !== sha || typeof blob.content !== 'string') {
      throw new Error(`无法读取 ${path} 的内容。`);
    }
    try {
      const bytes = Uint8Array.from(atob(blob.content), ch => ch.charCodeAt(0));
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { sha, value: JSON.parse(text) };
    } catch {
      throw new Error(`${path} 不是有效的 UTF-8 JSON 文件。`);
    }
  }

  async load() {
    if (this.#busy) throw new Error('正在读写数据，请稍后重试。');
    this.#busy = true;
    try {
      const repo = await this.#repository();
      const [config, data] = await Promise.all([this.#read(CONFIG, repo.branch), this.#read(this.#path, repo.branch)]);
      validateData(config.value, data.value);
      if (!this.#token) throw new Error('已断开连接，请重新登录。');
      this.#state = { repo, config, data };
      return structuredClone({ config: config.value, data: data.value });
    } finally {
      this.#busy = false;
    }
  }

  async poll() {
    if (this.#busy || this.#polling) return null;
    const state = this.#state;
    if (!state) throw new Error('请先加载私有仓库。');
    this.#polling = true;
    try {
      const repo = await this.#repository(state.repo);
      const entries = await this.#directory(repo);
      if (this.#state !== state || this.#busy) return null;
      const refresh = async (path, previous) => {
        const file = entries.find(entry => 'data/' + entry.name === path);
        if (file?.type !== 'file' || !isSha(file.sha)) throw new Error(`无法确认 ${path} 的版本。`);
        // 用同一次目录查询中的 SHA 读取两个文件，避免混用不同提交的内容。
        return file.sha === previous.sha ? previous : this.#decode(path, file.sha);
      };
      const [config, data] = await Promise.all([refresh(CONFIG, state.config), refresh(this.#path, state.data)]);
      // 手动刷新或保存优先。迟到的轮询响应不能把已推进的基线退回旧版。
      if (this.#state !== state || this.#busy || (config === state.config && data === state.data)) return null;
      validateData(config.value, data.value);
      this.#state = { repo, config, data };
      return structuredClone({ config: config.value, data: data.value });
    } finally {
      this.#polling = false;
    }
  }

  async save(base, next, message) {
    if (this.#busy) throw new Error('正在读写数据，请稍后重试。');
    const state = this.#state;
    if (!state) throw new Error('请先加载私有仓库。');
    if (typeof message !== 'string' || !message.trim()) throw new Error('请填写提交说明。');
    [base, next] = structuredClone([base, next]);
    validateData(state.config.value, base);
    validateData(state.config.value, next);
    this.#busy = true;
    try {
      let remote = state.data;
      for (let attempt = 0; ; attempt++) {
        const repo = await this.#repository(state.repo);
        if (!repo.writable) throw new Error('仓库只读或未确认写权限，未提交。请检查账号与令牌授权。');
        const config = await this.#read(CONFIG, repo.branch);
        if (config.sha !== state.config.sha) throw new Error('配置已变更，请重新加载后核对。');
        if (attempt) {
          remote = await this.#read(this.#path, repo.branch);
          validateData(config.value, remote.value);
        }
        // 编辑开始时的 base 可能早于最近的轮询版本，即使首次提交也必须三方合并。
        const data = mergeData(base, next, remote.value);
        validateData(config.value, data);
        let sha = remote.sha;
        if (!same(data, remote.value)) {
          try {
            const result = await this.#request(`/contents/${this.#path}`, {
              message, content: encode(data), sha, branch: repo.branch,
            });
            sha = result?.content?.sha;
            if (!isSha(sha)) throw new Error('未能确认提交后的版本，请重新加载并核对。');
          } catch (error) {
            if (attempt < 2 && [409, 422].includes(error.status)) continue;
            throw error;
          }
        }
        if (!this.#token) throw new Error('已断开连接，请重新登录。');
        this.#state = { repo, config, data: { value: data, sha } };
        return { data: structuredClone(data) };
      }
    } finally {
      this.#busy = false;
    }
  }

  async history(id) {
    const state = this.#state;
    if (!state || !state.data.value.compositions.some(row => row.id === id)) return [];
    const repo = await this.#repository(state.repo);
    const query = new URLSearchParams({ path: this.#path, sha: repo.branch, per_page: '100' });
    const commits = await this.#request(`/commits?${query}`);
    if (!Array.isArray(commits)) throw new Error('无法读取提交记录。');
    return commits.filter(c => isSha(c?.sha) && typeof c.commit?.message === 'string' &&
      c.commit.message.includes(`[${id}]`)).map(({ commit, sha }) => ({
      message: commit.message, at: commit.author?.date || commit.committer?.date || null,
      url: `https://github.com/${this.#repo}/commit/${sha}`,
    }));
  }
}
