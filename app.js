/**
 * ESC 방탈출 동호회 활동·모임 관리 클라이언트 스크립트 (Supabase + GitHub Pages 버전)
 *
 * 외부 CDN 의존성 없이 브라우저 기본 fetch로 Supabase REST API 및 RPC를 직접 호출합니다.
 */

// 표준 지역 목록 (강남, 홍대, 신촌 외 지역은 '기타'로 통합 관리)
const REGIONS = ["강남", "홍대", "신촌", "기타"];

const state = {
  user: null,
  credentials: { loginId: "", empNo: "" }, // RPC 서버 인증용 세션 자격증명
  mode: "member",
  memberThemes: [],
  memberFilter: "ALL",

  adminData: {
    members: [],
    themes: [],
    activities: [],
    schedules: [],
  },
  matcherSelectedMbrIds: new Set(),
  schedSelectedMbrIds: new Set(),
  editingSchdId: null,
  memberEditMode: false, // 회원 관리 조회/수정 모드 (기본: 조회)
  themeEditMode: false,  // 테마 관리 조회/수정 모드 (기본: 조회)
  inspectMbrId: "",      // 회원별 활동 조회 선택 회원 ID
  inspectFilter: "ALL",  // 회원별 활동 조회 상태 필터
  inspectEditMode: false, // 회원별 활동 조회 수정 토글 (기본: OFF)
};

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function horrorBadge(horrYn) {
  return horrYn === "Y" ? '<span class="badge badge-horror">공포</span>' : "";
}

// 지역 -> 매장 -> 테마명 한국어 가나다 순 정렬 비교 함수
function compareThemesKo(a, b) {
  return (
    String(a.rgn_nm || "").localeCompare(String(b.rgn_nm || ""), "ko") ||
    String(a.cafe_nm || "").localeCompare(String(b.cafe_nm || ""), "ko") ||
    String(a.thm_nm || "").localeCompare(String(b.thm_nm || ""), "ko")
  );
}

// 지역 드롭다운 표준 순서 정렬 (강남 -> 홍대 -> 신촌 -> 기타)
function sortRegions(list) {
  return [...list].sort((a, b) => {
    const ia = REGIONS.indexOf(a);
    const ib = REGIONS.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return String(a).localeCompare(String(b), "ko");
  });
}

// 한글 초성 19자 목록 (유니코드 완성형 음절 '가'~'힣' 분해용)
const KO_CHOSUNG = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ",
  "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];
const KO_CHOSUNG_SET = new Set(KO_CHOSUNG);

// 소문자화 및 공백 제거 정규화
function normalizeSearchText(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\s+/g, "");
}

// 한글 완성형 1글자에서 초성 추출 (그 외 문자는 그대로 반환)
function getChosungChar(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    return KO_CHOSUNG[Math.floor((code - 0xac00) / 588)];
  }
  return ch;
}

// 공백이 제거된 대상 문자열에서 순수 초성 또는 혼합어(예: 'ㅁㅅㄹ', '방ㅌㅊ', '2ㅎㅈ') 매칭
function matchesWithChosung(normalizedTarget, normalizedToken) {
  const tLen = normalizedTarget.length;
  const qLen = normalizedToken.length;
  if (qLen === 0) return true;
  if (qLen > tLen) return false;

  for (let i = 0; i <= tLen - qLen; i += 1) {
    let matched = true;
    for (let j = 0; j < qLen; j += 1) {
      const qc = normalizedToken[j];
      const tc = normalizedTarget[i + j];
      if (KO_CHOSUNG_SET.has(qc)) {
        if (getChosungChar(tc) !== qc) {
          matched = false;
          break;
        }
      } else if (tc !== qc) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

// 한글 초성 + 공백 무시 + 다중 단어 AND 검색 헬퍼 (외부 의존성 없음)
function matchesKoreanSearch(query, ...fields) {
  const trimmed = String(query ?? "").trim();
  if (!trimmed) return true;

  const normalizedFields = fields.map(normalizeSearchText).filter(Boolean);
  if (!normalizedFields.length) return false;
  const joinedNormalized = normalizedFields.join("");

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.every((rawToken) => {
    const token = normalizeSearchText(rawToken);
    if (!token) return true;

    // 1. 공백 무시 부분 문자열 매칭 (기존 검색 100% 호환 + 띄어쓰기 차이 허용)
    if (
      normalizedFields.some((field) => field.includes(token)) ||
      joinedNormalized.includes(token)
    ) {
      return true;
    }

    // 2. 초성 포함 토큰 매칭 (필드 경계 오탐을 막기 위해 필드별로 검사)
    let hasChosung = false;
    for (const ch of token) {
      if (KO_CHOSUNG_SET.has(ch)) {
        hasChosung = true;
        break;
      }
    }
    if (hasChosung) {
      return normalizedFields.some((field) => matchesWithChosung(field, token));
    }

    return false;
  });
}

// =====================================================================
// Supabase REST / RPC 호출 도우미
// =====================================================================
function getSupabaseConfig() {
  const cfg = window.ESC_CONFIG || {};
  const url = String(cfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = String(cfg.SUPABASE_ANON_KEY || "").trim();
  if (!url || !key) {
    throw new Error("Supabase 연결 정보(site/config.js)가 아직 설정되지 않았습니다.");
  }
  return { url, key };
}

async function sbFetch(path, options = {}) {
  const { url, key } = getSupabaseConfig();
  const headers = {
    apikey: key,
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  // 기존 JWT 형식(eyJ...) anon 키인 경우에만 Authorization Bearer 헤더를 추가합니다.
  if (key.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }

  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.hint)) || "요청 처리 중 오류가 발생했습니다.";
    throw new Error(msg);
  }
  return data;
}

async function sbRpc(fnName, params = {}) {
  return sbFetch(`rpc/${fnName}`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

// 현재 로그인한 사용자의 자격증명을 자동으로 담아 보안 RPC를 호출합니다.
async function sbAuthedRpc(fnName, params = {}) {
  return sbRpc(fnName, {
    p_login_id: state.credentials.loginId,
    p_emp_no: state.credentials.empNo,
    ...params,
  });
}

// 하단 토스트 메시지 표시
let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

// =====================================================================
// 1. 로그인 / 로그아웃 / 모드 전환
// =====================================================================
function clearLegacyLocalStorage() {
  localStorage.removeItem("esc_login_id");
  localStorage.removeItem("esc_emp_no");
}

async function loginWithCredentials(loginId, empNo, isAuto = false) {
  const errEl = document.getElementById("login-error");
  const submitBtn = document.querySelector('#login-form button[type="submit"]');
  errEl.hidden = true;
  if (submitBtn && !isAuto) {
    submitBtn.disabled = true;
    submitBtn.textContent = "확인 중...";
  }

  try {
    const res = await sbRpc("fn_login", {
      p_login_id: loginId,
      p_emp_no: empNo,
    });

    // 신버전 JSONB({ ok, member, error })와 구버전 배열 응답 모두 안전하게 처리
    let member = null;
    if (Array.isArray(res)) {
      member = res[0] || null;
    } else if (res && typeof res === "object") {
      if (res.ok === false) {
        throw new Error(res.error || "아이디 또는 비밀번호(사번)가 일치하지 않습니다.");
      }
      member = res.member || null;
    }
    if (!member) {
      throw new Error("아이디 또는 비밀번호(사번)가 일치하지 않습니다.");
    }

    state.user = member;
    state.credentials = { loginId: member.login_id, empNo: empNo.trim() };
    // 브라우저/탭을 닫으면 자격증명이 자동 삭제되도록 sessionStorage 사용
    sessionStorage.setItem("esc_login_id", member.login_id);
    sessionStorage.setItem("esc_emp_no", empNo.trim());
    clearLegacyLocalStorage();

    document.getElementById("login-view").hidden = true;
    document.getElementById("app-view").hidden = false;

    const roleText = member.admin_yn === "Y" ? " · 운영진" : "";
    document.getElementById("user-badge").textContent =
      `${member.mbr_nm} (${member.login_id}${roleText})`;

    const isAdmin = member.admin_yn === "Y";
    document.getElementById("btn-mode-member").hidden = !isAdmin;
    document.getElementById("btn-mode-admin").hidden = !isAdmin;

    await switchMode("member");
  } catch (err) {
    // 자동 로그인 실패 시 저장된 세션 정보를 정리합니다.
    if (isAuto) {
      sessionStorage.removeItem("esc_login_id");
      sessionStorage.removeItem("esc_emp_no");
      clearLegacyLocalStorage();
      return;
    }
    errEl.textContent = err.message;
    errEl.hidden = false;
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "입장하기";
    }
  }
}

function logout() {
  state.user = null;
  state.credentials = { loginId: "", empNo: "" };
  state.mode = "member";
  state.memberThemes = [];
  state.memberFilter = "ALL";
  state.adminData = { members: [], themes: [], activities: [], schedules: [] };
  state.matcherSelectedMbrIds.clear();
  state.schedSelectedMbrIds.clear();
  state.editingSchdId = null;
  state.memberEditMode = false;
  state.themeEditMode = false;
  state.inspectMbrId = "";
  state.inspectFilter = "ALL";
  state.inspectEditMode = false;

  sessionStorage.removeItem("esc_login_id");
  sessionStorage.removeItem("esc_emp_no");
  clearLegacyLocalStorage();

  // 이전 사용자 필터·검색어·토글 UI 상태 초기화
  document.querySelectorAll("#member-view .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.filter === "ALL");
  });
  document.getElementById("member-horror-filter").value = "";
  document.getElementById("member-region-filter").value = "";
  document.getElementById("member-search").value = "";
  document.getElementById("member-theme-tbody").innerHTML = "";

  document.querySelectorAll("#inspect-seg-group .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.inspectFilter === "ALL");
  });
  document.getElementById("inspect-horror-filter").value = "";
  document.getElementById("inspect-region-filter").value = "";
  document.getElementById("inspect-search").value = "";
  document.getElementById("inspect-edit-toggle").checked = false;
  document.getElementById("inspect-theme-tbody").innerHTML = "";

  document.getElementById("app-view").hidden = true;
  document.getElementById("login-view").hidden = false;
  document.getElementById("login-id-input").value = "";
  document.getElementById("emp-no-input").value = "";
  document.getElementById("login-id-input").focus();
}

async function switchMode(mode) {
  state.mode = mode;
  document.getElementById("member-view").hidden = mode !== "member";
  document.getElementById("admin-view").hidden = mode !== "admin";
  document.getElementById("btn-mode-member").classList.toggle("active", mode === "member");
  document.getElementById("btn-mode-admin").classList.toggle("active", mode === "admin");

  try {
    if (mode === "member") {
      await loadMemberThemes();
    } else {
      await loadAdminBootstrap();
    }
  } catch (err) {
    showToast(err.message);
  }
}

// =====================================================================
// 2. 일반 회원: 활동 기록 조회 및 개인 활동 체크
// =====================================================================
async function loadMemberThemes() {
  if (!state.memberThemes.length) {
    document.getElementById("member-theme-tbody").innerHTML =
      `<tr><td colspan="4" class="empty-cell">활동 기록을 불러오는 중...</td></tr>`;
  }
  state.memberThemes = ((await sbAuthedRpc("fn_get_member_themes")) || []).sort(compareThemesKo);

  const regionSelect = document.getElementById("member-region-filter");
  const prevRegion = regionSelect.value;
  const regions = sortRegions(new Set(state.memberThemes.map((t) => t.rgn_nm)));
  regionSelect.innerHTML =
    '<option value="">전체 지역</option>' +
    regions.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("");
  regionSelect.value = prevRegion;

  renderMemberThemes();
}

// 활동 기록 요약·필터·표 공통 렌더러 (일반 회원 화면 & 어드민 회원별 활동 조회 공용)
function renderActivityListView({
  all,
  statusFilter,
  horrorFilter,
  region,
  keyword,
  summaryEl,
  tbodyEl,
  editable,
  toggleAttr,
}) {
  const clubCnt = all.filter((t) => t.actv_type_cd === "CLUB").length;
  const prsnCnt = all.filter((t) => t.actv_type_cd === "PRSN").length;
  const todoCnt = all.length - clubCnt - prsnCnt;

  summaryEl.innerHTML = `
    <span class="pill">전체 <strong>${all.length}</strong></span>
    <span class="pill">미체험 <strong>${todoCnt}</strong></span>
    <span class="pill pill-club">ESC <strong>${clubCnt}</strong></span>
    <span class="pill pill-prsn">개인 <strong>${prsnCnt}</strong></span>
  `;

  const filtered = all.filter((t) => {
    if (statusFilter === "TODO" && t.actv_type_cd) return false;
    if (statusFilter === "CLUB" && t.actv_type_cd !== "CLUB") return false;
    if (statusFilter === "PRSN" && t.actv_type_cd !== "PRSN") return false;
    if (horrorFilter === "NO_HORROR" && t.horr_yn === "Y") return false;
    if (horrorFilter === "ONLY_HORROR" && t.horr_yn !== "Y") return false;
    if (region && t.rgn_nm !== region) return false;
    if (keyword && !matchesKoreanSearch(keyword, t.rgn_nm, t.cafe_nm, t.thm_nm)) {
      return false;
    }
    return true;
  });

  if (!filtered.length) {
    tbodyEl.innerHTML = `<tr><td colspan="4" class="empty-cell">조건에 맞는 테마가 없습니다.</td></tr>`;
    return;
  }

  tbodyEl.innerHTML = filtered
    .map((t) => {
      let rowClass = "row-todo";
      let statusCell;

      if (t.actv_type_cd === "CLUB") {
        rowClass = "row-club";
        const titleTip = t.actv_ym ? `ESC 공식 활동 (${t.actv_ym}) - 수정 불가` : "ESC 공식 활동 - 수정 불가";
        statusCell = `<span class="badge badge-club badge-static" title="${escapeHtml(titleTip)}">🔒 ESC</span>`;
      } else if (t.actv_type_cd === "PRSN") {
        rowClass = "row-prsn";
        statusCell = editable
          ? `
            <button
              type="button"
              class="badge badge-prsn badge-toggle"
              ${toggleAttr}="${t.thm_id}"
              data-actv-id="${escapeHtml(t.actv_id || "")}"
              data-done="false"
              title="클릭하면 미체험으로 변경됩니다"
            >✓ 개인</button>
          `
          : `<span class="badge badge-prsn badge-static">✓ 개인</span>`;
      } else {
        statusCell = editable
          ? `
            <button
              type="button"
              class="badge badge-todo badge-toggle"
              ${toggleAttr}="${t.thm_id}"
              data-done="true"
              title="클릭하면 개인 체험으로 변경됩니다"
            >미체험</button>
          `
          : `<span class="badge badge-todo badge-static">미체험</span>`;
      }

      return `
        <tr class="${rowClass}">
          <td class="col-status">${statusCell}</td>
          <td class="col-fit">${escapeHtml(t.rgn_nm)}</td>
          <td class="col-fit">${escapeHtml(t.cafe_nm)}</td>
          <td><strong>${escapeHtml(t.thm_nm)}</strong>${horrorBadge(t.horr_yn)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderMemberThemes() {
  renderActivityListView({
    all: state.memberThemes,
    statusFilter: state.memberFilter,
    horrorFilter: document.getElementById("member-horror-filter").value,
    region: document.getElementById("member-region-filter").value,
    keyword: document.getElementById("member-search").value.trim(),
    summaryEl: document.getElementById("member-summary"),
    tbodyEl: document.getElementById("member-theme-tbody"),
    editable: true,
    toggleAttr: "data-personal-toggle",
  });
}

async function togglePersonalActivity(thmId, done, btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    await sbAuthedRpc("fn_toggle_personal", {
      p_thm_id: thmId,
      p_done: done,
    });
    await loadMemberThemes();
    showToast(done ? "개인 체험으로 변경했습니다." : "미체험으로 변경했습니다.");
  } catch (err) {
    if (btnEl) btnEl.disabled = false;
    showToast(err.message);
  }
}

// =====================================================================
// 3. 운영진: 전체 데이터 로드 및 3개 탭 렌더링
// =====================================================================
async function loadAdminBootstrap() {
  if (!state.adminData.themes.length) {
    document.getElementById("matcher-result-tbody").innerHTML =
      `<tr><td colspan="4" class="empty-cell">운영진 데이터를 불러오는 중...</td></tr>`;
    document.getElementById("schedule-list").innerHTML =
      `<p class="muted">모임 일정을 불러오는 중...</p>`;
  }
  const data = await sbAuthedRpc("fn_admin_bootstrap");
  state.adminData = {
    members: (data.members || []).sort((a, b) => String(a.mbr_nm).localeCompare(String(b.mbr_nm), "ko")),
    themes: (data.themes || []).sort(compareThemesKo),
    activities: data.activities || [],
    schedules: data.schedules || [],
  };
  renderMatcherTab();
  renderSchedulesTab();
  renderMemberLogTab();
  renderMasterTab();
}

// ---------------- 탭 1: 모임 테마 찾기 ----------------
function getUnplayedThemesForSelected() {
  const { themes, activities } = state.adminData;
  const selectedIds = state.matcherSelectedMbrIds;
  if (selectedIds.size === 0) return [];

  const playedThemeIds = new Set();
  for (const act of activities) {
    if (selectedIds.has(act.mbr_id)) {
      playedThemeIds.add(act.thm_id);
    }
  }

  const region = document.getElementById("matcher-region-filter").value;
  const horrorFilter = document.getElementById("matcher-horror-filter").value;
  return themes.filter((t) => {
    if (t.use_yn !== "Y") return false;
    if (horrorFilter === "NO_HORROR" && t.horr_yn === "Y") return false;
    if (horrorFilter === "ONLY_HORROR" && t.horr_yn !== "Y") return false;
    if (playedThemeIds.has(t.thm_id)) return false;
    if (region && t.rgn_nm !== region) return false;
    return true;
  });
}

function renderMatcherTab() {
  const activeMembers = state.adminData.members.filter((m) => m.actv_yn === "Y");

  document.getElementById("matcher-member-chips").innerHTML = activeMembers
    .map((m) => {
      const selected = state.matcherSelectedMbrIds.has(m.mbr_id) ? "selected" : "";
      return `
        <button type="button" class="chip ${selected}" data-matcher-mbr="${m.mbr_id}">
          ${escapeHtml(m.mbr_nm)}
        </button>
      `;
    })
    .join("");

  const regionSelect = document.getElementById("matcher-region-filter");
  const prevRegion = regionSelect.value;
  const regions = sortRegions(
    new Set(state.adminData.themes.filter((t) => t.use_yn === "Y").map((t) => t.rgn_nm))
  );
  regionSelect.innerHTML =
    '<option value="">전체 지역</option>' +
    regions.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("");
  regionSelect.value = prevRegion;

  renderMatcherResults();
}

function renderMatcherResults() {
  const selectedNames = state.adminData.members
    .filter((m) => state.matcherSelectedMbrIds.has(m.mbr_id))
    .map((m) => m.mbr_nm);

  const candidates = getUnplayedThemesForSelected();
  const titleEl = document.getElementById("matcher-result-title");
  const subEl = document.getElementById("matcher-result-sub");
  const copyBtn = document.getElementById("btn-copy-kakao");
  const tbody = document.getElementById("matcher-result-tbody");

  if (selectedNames.length === 0) {
    titleEl.textContent = "전원 미체험 테마";
    subEl.textContent = "위에서 참여 인원을 1명 이상 선택해 주세요.";
    copyBtn.disabled = true;
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">참여 인원을 선택하면 추천 테마가 바로 표시됩니다.</td></tr>`;
    return;
  }

  titleEl.textContent = `전원 미체험 테마 (${candidates.length}개)`;
  subEl.textContent = `선택 인원(${selectedNames.length}명): ${selectedNames.join(", ")}`;
  copyBtn.disabled = candidates.length === 0;

  if (candidates.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">선택한 인원 모두가 안 해본 테마가 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = candidates
    .map(
      (t) => `
      <tr>
        <td class="col-fit">${escapeHtml(t.rgn_nm)}</td>
        <td class="col-fit">${escapeHtml(t.cafe_nm)}</td>
        <td><strong>${escapeHtml(t.thm_nm)}</strong>${horrorBadge(t.horr_yn)}</td>
        <td class="col-action">
          <button type="button" class="btn btn-outline btn-sm" data-quick-schedule="${t.thm_id}">
            이 테마로 모임 등록 →
          </button>
        </td>
      </tr>
    `
    )
    .join("");
}

async function copyKakaoCandidates() {
  const selectedNames = state.adminData.members
    .filter((m) => state.matcherSelectedMbrIds.has(m.mbr_id))
    .map((m) => m.mbr_nm);
  const candidates = getUnplayedThemesForSelected();
  if (!candidates.length) return;

  const horrorFilter = document.getElementById("matcher-horror-filter").value;
  const filterTag =
    horrorFilter === "NO_HORROR" ? " · 공포 제외" : horrorFilter === "ONLY_HORROR" ? " · 공포만" : "";
  const lines = [
    `[ESC 방탈출 모임 후보 테마 (${candidates.length}개${filterTag})]`,
    `참여 인원: ${selectedNames.join(", ")}`,
    "",
    ...candidates.map((t) => {
      const tag = t.horr_yn === "Y" ? " [공포]" : "";
      return `- [${t.rgn_nm}] ${t.cafe_nm} - ${t.thm_nm}${tag}`;
    }),
  ];

  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    showToast("카톡 공유용 테마 리스트를 복사했습니다!");
  } catch {
    showToast("클립보드 복사에 실패했습니다. 브라우저 권한을 확인해 주세요.");
  }
}

// ---------------- 탭 2: 월별 모임 일정 관리 ----------------
function initScheduleYearMonthSelects() {
  const yearSel = document.getElementById("sched-year");
  const monthSel = document.getElementById("sched-month");
  if (!yearSel.options.length) {
    const years = [];
    for (let y = 2024; y <= 2030; y++) years.push(y);
    yearSel.innerHTML = years.map((y) => `<option value="${y}">${y}년</option>`).join("");
  }
  if (!monthSel.options.length) {
    const months = [];
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, "0");
      months.push(`<option value="${mm}">${m}월</option>`);
    }
    monthSel.innerHTML = months.join("");
  }
  if (!state.editingSchdId && !yearSel.dataset.initialized) {
    const now = new Date();
    yearSel.value = String(now.getFullYear());
    monthSel.value = String(now.getMonth() + 1).padStart(2, "0");
    yearSel.dataset.initialized = "true";
  }
}

function setScheduleYearMonth(ymStr) {
  initScheduleYearMonthSelects();
  const [y, m] = String(ymStr || "").split("-");
  if (y) document.getElementById("sched-year").value = y;
  if (m) document.getElementById("sched-month").value = m.padStart(2, "0");
}

function getScheduleYearMonth() {
  const y = document.getElementById("sched-year").value;
  const m = document.getElementById("sched-month").value;
  return `${y}-${m}`;
}

function formatThemeLabel(t) {
  return `[${t.rgn_nm}] ${t.cafe_nm} - ${t.thm_nm}`;
}

function setSelectedScheduleTheme(thmId) {
  const hiddenInput = document.getElementById("sched-theme");
  const searchInput = document.getElementById("sched-theme-search");
  const found = state.adminData.themes.find((t) => t.thm_id === thmId);
  if (found) {
    hiddenInput.value = found.thm_id;
    searchInput.value = formatThemeLabel(found);
  } else {
    hiddenInput.value = "";
    searchInput.value = "";
  }
}

function renderThemeSearchDropdown(query = "") {
  const dropdown = document.getElementById("sched-theme-dropdown");
  const selectedId = document.getElementById("sched-theme").value;

  // 표시 여부 Y인 테마(또는 현재 수정 중인 테마) 대상 초성·다중 단어 검색
  const list = state.adminData.themes.filter((t) => {
    if (t.use_yn !== "Y" && t.thm_id !== selectedId) return false;
    return matchesKoreanSearch(query, t.rgn_nm, t.cafe_nm, t.thm_nm);
  });

  if (!list.length) {
    dropdown.innerHTML = `<div class="ss-empty">검색 결과가 없습니다.</div>`;
    return;
  }

  dropdown.innerHTML = list
    .map(
      (t) => `
      <button
        type="button"
        class="ss-item ${t.thm_id === selectedId ? "selected" : ""}"
        data-pick-theme="${t.thm_id}"
      >
        <span>${escapeHtml(formatThemeLabel(t))}</span>
        ${horrorBadge(t.horr_yn)}
      </button>
    `
    )
    .join("");
}

function renderSchedulesTab() {
  initScheduleYearMonthSelects();
  const activeMembers = state.adminData.members.filter((m) => m.actv_yn === "Y");

  // 현재 선택된 테마 라벨 유지
  const currentThmId = document.getElementById("sched-theme").value;
  if (currentThmId) {
    setSelectedScheduleTheme(currentThmId);
  }

  document.getElementById("sched-member-chips").innerHTML = activeMembers
    .map((m) => {
      const selected = state.schedSelectedMbrIds.has(m.mbr_id) ? "selected" : "";
      return `
        <button type="button" class="chip ${selected}" data-sched-mbr="${m.mbr_id}">
          ${escapeHtml(m.mbr_nm)}
        </button>
      `;
    })
    .join("");

  const ymSelect = document.getElementById("sched-filter-ym");
  const prevYm = ymSelect.value;
  const yms = [...new Set(state.adminData.schedules.map((s) => s.actv_dt.slice(0, 7)))].sort().reverse();
  ymSelect.innerHTML =
    '<option value="">전체 기간</option>' +
    yms.map((ym) => `<option value="${escapeHtml(ym)}">${escapeHtml(ym)}</option>`).join("");
  ymSelect.value = prevYm;

  renderScheduleList();
}

function renderScheduleList() {
  const listEl = document.getElementById("schedule-list");
  const titleEl = document.getElementById("schedule-list-title");
  const filterStat = document.getElementById("sched-filter-stat").value;
  const filterYm = document.getElementById("sched-filter-ym").value;

  const schedules = state.adminData.schedules.filter((s) => {
    if (filterStat && s.stat_cd !== filterStat) return false;
    if (filterYm && !s.actv_dt.startsWith(filterYm)) return false;
    return true;
  });

  titleEl.textContent = `등록된 모임 일정 (${schedules.length}건)`;

  if (!schedules.length) {
    listEl.innerHTML = `<p class="muted">조건에 맞는 모임 일정이 없습니다.</p>`;
    return;
  }

  listEl.innerHTML = schedules
    .map((s) => {
      const memberNames = s.members.map((m) => m.mbr_nm).join(", ");
      const isPlan = s.stat_cd === "PLAN";
      const badge = isPlan
        ? `<span class="badge badge-plan">예정</span>`
        : `<span class="badge badge-club">활동 완료</span>`;

      const actions = isPlan
        ? `
          <button type="button" class="btn btn-outline btn-sm" data-edit-schd="${s.schd_id}">수정</button>
          <button type="button" class="btn btn-success btn-sm" data-complete-schd="${s.schd_id}">
            활동 완료 (기록 자동 반영)
          </button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-schd="${s.schd_id}">삭제</button>
        `
        : `
          <button type="button" class="btn btn-outline btn-sm" data-edit-schd="${s.schd_id}">수정</button>
          <span class="lock-hint">동호회 기록 반영됨</span>
        `;

      return `
        <div class="schedule-item">
          <div class="schedule-meta">
            <div class="schedule-title">
              ${badge}
              <span>${escapeHtml(s.actv_dt)}</span>
              <span>[${escapeHtml(s.rgn_nm)}] ${escapeHtml(s.cafe_nm)} - ${escapeHtml(s.thm_nm)}${horrorBadge(s.horr_yn)}</span>
            </div>
            <div class="muted">참여(${s.members.length}명): ${escapeHtml(memberNames)}</div>
            ${s.memo_txt ? `<div class="muted">메모: ${escapeHtml(s.memo_txt)}</div>` : ""}
          </div>
          <div class="schedule-actions">${actions}</div>
        </div>
      `;
    })
    .join("");
}

function startEditSchedule(schdId) {
  const target = state.adminData.schedules.find((s) => s.schd_id === schdId);
  if (!target) return;

  state.editingSchdId = schdId;
  document.getElementById("sched-form-title").textContent =
    `모임 일정 수정 (${target.actv_dt}${target.stat_cd === "DONE" ? " · 완료된 과거 모임" : ""})`;
  document.getElementById("sched-form-sub").textContent =
    target.stat_cd === "DONE"
      ? "수정 저장 시 연결된 참여자 전원의 동호회 공식 기록(CLUB)도 함께 자동 업데이트됩니다."
      : "예정된 모임의 날짜, 테마, 참여 인원, 메모를 수정합니다.";
  document.getElementById("btn-submit-sched").textContent = "수정 저장";
  document.getElementById("btn-cancel-sched-edit").hidden = false;

  setScheduleYearMonth(target.actv_dt);
  setSelectedScheduleTheme(target.thm_id);
  document.getElementById("sched-memo").value = target.memo_txt || "";
  state.schedSelectedMbrIds = new Set(target.members.map((m) => m.mbr_id));
  renderSchedulesTab();

  document.getElementById("schedule-form-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

function resetScheduleForm() {
  state.editingSchdId = null;
  document.getElementById("sched-form-title").textContent = "새 모임 일정 등록";
  document.getElementById("sched-form-sub").textContent =
    "모임 완료 버튼을 누르면 참여자 전원의 동호회 공식 기록으로 자동 반영됩니다.";
  document.getElementById("btn-submit-sched").textContent = "모임 일정 등록";
  document.getElementById("btn-cancel-sched-edit").hidden = true;
  document.getElementById("schedule-form").reset();
  setSelectedScheduleTheme("");
  const now = new Date();
  setScheduleYearMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
  state.schedSelectedMbrIds.clear();
  renderSchedulesTab();
}

// ---------------- 탭 3: 회원별 활동 조회 (개인 화면 동일 UI + 수정 토글) ----------------
function renderMemberLogTab() {
  const { members, themes } = state.adminData;
  const mbrSelect = document.getElementById("inspect-mbr-id");
  const prevId = state.inspectMbrId || mbrSelect.value;

  mbrSelect.innerHTML = members
    .map((m) => {
      const inactiveTag = m.actv_yn === "N" ? " · 비활성" : "";
      return `<option value="${m.mbr_id}">${escapeHtml(m.mbr_nm)} (${escapeHtml(m.login_id)}${inactiveTag})</option>`;
    })
    .join("");

  if (prevId && members.some((m) => m.mbr_id === prevId)) {
    state.inspectMbrId = prevId;
  } else if (state.user && members.some((m) => m.mbr_id === state.user.mbr_id)) {
    state.inspectMbrId = state.user.mbr_id;
  } else {
    state.inspectMbrId = members[0]?.mbr_id || "";
  }
  mbrSelect.value = state.inspectMbrId;

  const regionSelect = document.getElementById("inspect-region-filter");
  const prevRegion = regionSelect.value;
  const regions = sortRegions(new Set(themes.map((t) => t.rgn_nm)));
  regionSelect.innerHTML =
    '<option value="">전체 지역</option>' +
    regions.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("");
  regionSelect.value = prevRegion;

  document.getElementById("inspect-edit-toggle").checked = state.inspectEditMode;
  renderInspectThemes();
}

function renderInspectThemes() {
  const { members, themes, activities } = state.adminData;
  const targetMember = members.find((m) => m.mbr_id === state.inspectMbrId);
  const hintEl = document.getElementById("inspect-mode-hint");
  const tbody = document.getElementById("inspect-theme-tbody");

  if (!targetMember) {
    document.getElementById("inspect-summary").innerHTML = "";
    tbody.innerHTML = `<tr><td colspan="4" class="empty-cell">조회할 회원을 선택해 주세요.</td></tr>`;
    return;
  }

  // 수정 모드 안내 문구 갱신
  if (state.inspectEditMode) {
    hintEl.textContent = `현재 [${targetMember.mbr_nm}] 님의 개인 기록 수정 모드입니다. 미체험 ↔ 개인을 클릭하면 즉시 반영됩니다. (ESC 기록은 수정 불가)`;
    hintEl.classList.add("hint-edit-on");
  } else {
    hintEl.textContent = `조회 전용 모드입니다. [${targetMember.mbr_nm}] 님의 기록을 수정하려면 위 수정 모드 토글을 켜세요.`;
    hintEl.classList.remove("hint-edit-on");
  }

  // 선택 회원의 활동 기록을 테마 ID 기준 맵으로 구성 (일반 회원 화면과 동일 구조)
  const actvByTheme = new Map();
  for (const a of activities) {
    if (a.mbr_id === targetMember.mbr_id) {
      actvByTheme.set(a.thm_id, a);
    }
  }

  const all = themes.map((t) => {
    const a = actvByTheme.get(t.thm_id);
    return {
      ...t,
      actv_id: a ? a.actv_id : null,
      actv_ym: a ? a.actv_ym : null,
      actv_type_cd: a ? a.actv_type_cd : null,
    };
  });

  renderActivityListView({
    all,
    statusFilter: state.inspectFilter,
    horrorFilter: document.getElementById("inspect-horror-filter").value,
    region: document.getElementById("inspect-region-filter").value,
    keyword: document.getElementById("inspect-search").value.trim(),
    summaryEl: document.getElementById("inspect-summary"),
    tbodyEl: tbody,
    editable: state.inspectEditMode,
    toggleAttr: "data-inspect-toggle",
  });
}

async function toggleInspectPersonalActivity(thmId, actvId, done, btnEl) {
  if (!state.inspectMbrId) return;
  if (btnEl) btnEl.disabled = true;
  try {
    if (done) {
      const res = await sbAuthedRpc("fn_admin_upsert_activity", {
        p_mbr_id: state.inspectMbrId,
        p_thm_id: thmId,
        p_actv_type_cd: "PRSN",
        p_actv_ym: null,
      });
      // 전체 부트스트랩 재조회 없이 로컬 활동 목록에 즉시 반영
      state.adminData.activities = state.adminData.activities.filter(
        (a) => !(a.mbr_id === state.inspectMbrId && a.thm_id === thmId)
      );
      state.adminData.activities.unshift({
        actv_id: (res && res.actv_id) || "",
        mbr_id: state.inspectMbrId,
        thm_id: thmId,
        schd_id: null,
        actv_ym: null,
        actv_type_cd: "PRSN",
      });
    } else if (actvId) {
      await sbAuthedRpc("fn_admin_delete_activity", { p_actv_id: actvId });
      state.adminData.activities = state.adminData.activities.filter((a) => a.actv_id !== actvId);
    }
    // 영향받는 화면만 가볍게 갱신
    renderInspectThemes();
    renderMatcherResults();
    renderAdminRecords();

    const mbrNm = state.adminData.members.find((m) => m.mbr_id === state.inspectMbrId)?.mbr_nm || "선택 회원";
    showToast(
      done
        ? `${mbrNm} 님의 개인 체험으로 변경했습니다.`
        : `${mbrNm} 님의 미체험으로 변경했습니다.`
    );
  } catch (err) {
    if (btnEl) btnEl.disabled = false;
    showToast(err.message);
  }
}

// ---------------- 탭 4: 회원 · 테마 · 기록 관리 ----------------
function renderMasterTab() {
  const { members, themes } = state.adminData;

  // 회원 관리 모드 UI 동기화
  const mbrBtn = document.getElementById("btn-toggle-member-edit");
  mbrBtn.textContent = state.memberEditMode ? "조회 모드로 전환" : "수정 모드";
  mbrBtn.classList.toggle("btn-primary", state.memberEditMode);
  mbrBtn.classList.toggle("btn-outline", !state.memberEditMode);
  document.getElementById("add-member-form").hidden = !state.memberEditMode;
  document.getElementById("th-member-save").hidden = !state.memberEditMode;

  document.getElementById("admin-member-tbody").innerHTML = members
    .map((m) => {
      if (!state.memberEditMode) {
        return `
          <tr>
            <td>${escapeHtml(m.login_id)}</td>
            <td class="muted">${escapeHtml(m.emp_no)}</td>
            <td><strong>${escapeHtml(m.mbr_nm)}</strong></td>
            <td>${m.admin_yn === "Y" ? '<span class="badge badge-club">운영진</span>' : '<span class="muted">일반</span>'}</td>
            <td>${m.actv_yn === "Y" ? '<span class="badge badge-prsn">활동중</span>' : '<span class="badge badge-todo">비활성</span>'}</td>
          </tr>
        `;
      }
      return `
      <tr data-member-row="${m.mbr_id}">
        <td><input type="text" class="table-input" data-field="login_id" value="${escapeHtml(m.login_id)}" /></td>
        <td><input type="text" class="table-input" data-field="emp_no" value="${escapeHtml(m.emp_no)}" /></td>
        <td><input type="text" class="table-input" data-field="mbr_nm" value="${escapeHtml(m.mbr_nm)}" /></td>
        <td>
          <select data-field="admin_yn">
            <option value="N" ${m.admin_yn === "N" ? "selected" : ""}>일반</option>
            <option value="Y" ${m.admin_yn === "Y" ? "selected" : ""}>운영진</option>
          </select>
        </td>
        <td>
          <select data-field="actv_yn">
            <option value="Y" ${m.actv_yn === "Y" ? "selected" : ""}>활동중</option>
            <option value="N" ${m.actv_yn === "N" ? "selected" : ""}>비활성</option>
          </select>
        </td>
        <td class="col-action">
          <button type="button" class="btn btn-outline btn-sm" data-save-member="${m.mbr_id}">저장</button>
        </td>
      </tr>
    `;
    })
    .join("");

  // 테마 관리 모드 UI 동기화
  const thmBtn = document.getElementById("btn-toggle-theme-edit");
  thmBtn.textContent = state.themeEditMode ? "조회 모드로 전환" : "수정 모드";
  thmBtn.classList.toggle("btn-primary", state.themeEditMode);
  thmBtn.classList.toggle("btn-outline", !state.themeEditMode);
  document.getElementById("add-theme-form").hidden = !state.themeEditMode;
  document.getElementById("th-theme-save").hidden = !state.themeEditMode;

  document.getElementById("admin-theme-tbody").innerHTML = themes
    .map((t) => {
      if (!state.themeEditMode) {
        return `
          <tr>
            <td>${escapeHtml(t.rgn_nm)}</td>
            <td>${escapeHtml(t.cafe_nm)}</td>
            <td><strong>${escapeHtml(t.thm_nm)}</strong></td>
            <td>${t.horr_yn === "Y" ? '<span class="badge badge-horror" style="margin-left:0">공포</span>' : '<span class="muted">일반</span>'}</td>
            <td>${t.use_yn === "Y" ? '<span class="badge badge-prsn">Y</span>' : '<span class="badge badge-todo">N</span>'}</td>
          </tr>
        `;
      }
      const normalizedRegion = REGIONS.includes(t.rgn_nm) ? t.rgn_nm : "기타";
      const regionOpts = REGIONS.map(
        (r) => `<option value="${r}" ${normalizedRegion === r ? "selected" : ""}>${r}</option>`
      ).join("");
      return `
      <tr data-theme-row="${t.thm_id}">
        <td>
          <select data-field="rgn_nm">${regionOpts}</select>
        </td>
        <td><input type="text" class="table-input" data-field="cafe_nm" value="${escapeHtml(t.cafe_nm)}" /></td>
        <td><input type="text" class="table-input table-input-wide" data-field="thm_nm" value="${escapeHtml(t.thm_nm)}" /></td>
        <td>
          <select data-field="horr_yn">
            <option value="N" ${t.horr_yn === "N" ? "selected" : ""}>일반</option>
            <option value="Y" ${t.horr_yn === "Y" ? "selected" : ""}>공포</option>
          </select>
        </td>
        <td>
          <select data-field="use_yn">
            <option value="Y" ${t.use_yn === "Y" ? "selected" : ""}>Y</option>
            <option value="N" ${t.use_yn === "N" ? "selected" : ""}>N</option>
          </select>
        </td>
        <td class="col-action">
          <button type="button" class="btn btn-outline btn-sm" data-save-theme="${t.thm_id}">저장</button>
        </td>
      </tr>
    `;
    })
    .join("");

  const mbrOptions = members
    .map((m) => `<option value="${m.mbr_id}">${escapeHtml(m.mbr_nm)} (${escapeHtml(m.login_id)})</option>`)
    .join("");
  document.getElementById("rec-mbr-id").innerHTML = mbrOptions;

  const filterSelect = document.getElementById("rec-filter-mbr");
  const prevFilterMbr = filterSelect.value;
  filterSelect.innerHTML = '<option value="">전체 회원 보기</option>' + mbrOptions;
  filterSelect.value = prevFilterMbr;

  document.getElementById("rec-thm-id").innerHTML = themes
    .map(
      (t) =>
        `<option value="${t.thm_id}">[${escapeHtml(t.rgn_nm)}] ${escapeHtml(t.cafe_nm)} - ${escapeHtml(t.thm_nm)}</option>`
    )
    .join("");

  renderAdminRecords();
}

function renderAdminRecords() {
  const { members, themes, activities } = state.adminData;
  const mbrMap = Object.fromEntries(members.map((m) => [m.mbr_id, m.mbr_nm]));
  const thmMap = Object.fromEntries(themes.map((t) => [t.thm_id, `[${t.rgn_nm}] ${t.thm_nm}`]));

  const filterMbrId = document.getElementById("rec-filter-mbr").value;
  const matched = filterMbrId ? activities.filter((a) => a.mbr_id === filterMbrId) : activities;
  const list = filterMbrId ? matched : matched.slice(0, 80);

  const hintEl = document.getElementById("rec-count-hint");
  if (hintEl) {
    hintEl.textContent = filterMbrId
      ? `총 ${matched.length}건`
      : `최근 ${list.length}건 / 전체 ${matched.length}건 표시`;
  }

  document.getElementById("admin-record-tbody").innerHTML = list
    .map(
      (a) => `
      <tr>
        <td>${escapeHtml(mbrMap[a.mbr_id] || a.mbr_id)}</td>
        <td>${escapeHtml(thmMap[a.thm_id] || a.thm_id)}</td>
        <td>
          <span class="badge ${a.actv_type_cd === "CLUB" ? "badge-club" : "badge-prsn"}">
            ${a.actv_type_cd === "CLUB" ? "ESC" : "개인"}
          </span>
        </td>
        <td class="muted">${escapeHtml(a.actv_ym || "-")}</td>
        <td class="col-action">
          <button type="button" class="btn btn-danger btn-sm" data-delete-actv="${a.actv_id}">삭제</button>
        </td>
      </tr>
    `
    )
    .join("");
}

// 운영진 탭별 우측 상단 도움말 내용
const ADMIN_HELP = {
  matcher: `
    <strong>모임 테마 찾기 사용법</strong>
    <ul>
      <li><strong>인원 선택:</strong> 함께 갈 멤버를 클릭하면 선택 인원 <strong>전원이 아직 안 해본 테마</strong>만 즉시 추려집니다.</li>
      <li><strong>공포 필터 & 카톡 복사:</strong> <code>공포 제외 / 공포만 보기</code>로 원하는 장르만 추린 뒤 <code>카톡 공유용 복사</code>를 눌러 단톡방에 바로 공유하세요.</li>
      <li><strong>빠른 연결:</strong> <code>이 테마로 모임 등록 →</code>을 누르면 인원과 테마가 일정 등록 폼에 자동 입력됩니다.</li>
    </ul>
  `,
  schedules: `
    <strong>월별 모임 관리 사용법</strong>
    <ul>
      <li><strong>모임 완료 자동 반영:</strong> 예정 모임의 <code>활동 완료</code>를 누르면 참여자 전원의 동호회 공식 기록(CLUB)에 자동 저장됩니다.</li>
      <li><strong>과거 기록 수정:</strong> 완료된 과거 모임도 <code>수정</code> 버튼으로 날짜·테마·참여자를 고치면 개인 기록까지 함께 동기화됩니다.</li>
      <li><strong>필터:</strong> 상태(예정/완료)와 연월별로 과거 모임 이력을 빠르게 찾아볼 수 있습니다.</li>
    </ul>
  `,
  "member-log": `
    <strong>회원별 활동 조회 사용법</strong>
    <ul>
      <li><strong>개인 화면 그대로 조회:</strong> 상단에서 회원을 고르면 해당 회원이 본인 화면에서 보는 것과 똑같은 활동 목록을 확인할 수 있습니다.</li>
      <li><strong>수정 모드 토글:</strong> 토글을 켜면 실제 그 회원이 누르는 것처럼 <code>미체험 ↔ 개인</code>을 원클릭으로 대신 수정할 수 있습니다.</li>
      <li><strong>ESC 기록 보호:</strong> <code>🔒 ESC</code> 공식 기록은 수정 모드에서도 잠금 상태가 유지됩니다.</li>
    </ul>
  `,
  master: `
    <strong>회원 · 테마 · 기록 관리 사용법</strong>
    <ul>
      <li><strong>회원 관리:</strong> 신규 회원을 등록하거나 아이디(메일 @앞)·사번·운영진 권한·활동 상태를 수정할 수 있습니다.</li>
      <li><strong>테마 관리:</strong> 지역 선택·매장·테마명·장르(공포/일반)·표시 여부(<code>Y</code>/<code>N</code>)를 바로 수정하고 저장할 수 있습니다.</li>
      <li><strong>활동 기록 보정:</strong> 개별 ESC/개인 기록을 추가·수정·삭제하면 연결된 월별 모임 일정도 자동으로 함께 반영됩니다.</li>
    </ul>
  `,
};

function updateAdminHelp(tabName) {
  const el = document.getElementById("admin-help-popover");
  if (el) {
    el.innerHTML = ADMIN_HELP[tabName] || ADMIN_HELP.matcher;
  }
}

function switchAdminTab(tabName) {
  document.querySelectorAll(".admin-tabs .tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.hidden = panel.id !== `tab-${tabName}`;
  });
  updateAdminHelp(tabName);
}

// =====================================================================
// 4. 이벤트 바인딩 및 초기화
// =====================================================================
function bindEvents() {
  // 인포메이션(i) 버튼 클릭 토글 (모바일/키보드 대응) 및 외부 클릭/ESC 닫기
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".info-btn");
    if (btn) {
      const wrap = btn.closest(".info-help");
      const willOpen = !wrap.classList.contains("open");
      document.querySelectorAll(".info-help.open").forEach((el) => {
        el.classList.remove("open");
        el.querySelector(".info-btn")?.setAttribute("aria-expanded", "false");
      });
      if (willOpen) {
        wrap.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
      }
      return;
    }
    if (!e.target.closest(".info-help")) {
      document.querySelectorAll(".info-help.open").forEach((el) => {
        el.classList.remove("open");
        el.querySelector(".info-btn")?.setAttribute("aria-expanded", "false");
      });
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".info-help.open").forEach((el) => {
        el.classList.remove("open");
        el.querySelector(".info-btn")?.setAttribute("aria-expanded", "false");
      });
    }
  });

  document.getElementById("login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const loginId = document.getElementById("login-id-input").value.trim();
    const empNo = document.getElementById("emp-no-input").value.trim();
    if (loginId && empNo) loginWithCredentials(loginId, empNo);
  });

  document.getElementById("btn-mode-member").addEventListener("click", () => switchMode("member"));
  document.getElementById("btn-mode-admin").addEventListener("click", () => switchMode("admin"));
  document.getElementById("btn-logout").addEventListener("click", logout);

  document.querySelectorAll("#member-view .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#member-view .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.memberFilter = btn.dataset.filter;
      renderMemberThemes();
    });
  });
  document.getElementById("member-horror-filter").addEventListener("change", renderMemberThemes);
  document.getElementById("member-region-filter").addEventListener("change", renderMemberThemes);
  document.getElementById("member-search").addEventListener("input", renderMemberThemes);

  document.getElementById("member-theme-tbody").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-personal-toggle]");
    if (!btn || btn.disabled) return;
    togglePersonalActivity(btn.dataset.personalToggle, btn.dataset.done === "true", btn);
  });

  document.querySelectorAll(".admin-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchAdminTab(btn.dataset.tab));
  });

  document.querySelectorAll("#tab-master .subtabs .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tab-master .subtabs .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.subtab;
      ["members", "themes", "records"].forEach((name) => {
        document.getElementById(`subtab-${name}`).hidden = name !== target;
      });
    });
  });

  // 탭 1: 모임 테마 찾기
  document.getElementById("matcher-member-chips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-matcher-mbr]");
    if (!chip) return;
    const id = chip.dataset.matcherMbr;
    if (state.matcherSelectedMbrIds.has(id)) state.matcherSelectedMbrIds.delete(id);
    else state.matcherSelectedMbrIds.add(id);
    renderMatcherTab();
  });

  document.getElementById("btn-clear-matcher").addEventListener("click", () => {
    state.matcherSelectedMbrIds.clear();
    renderMatcherTab();
  });
  document.getElementById("matcher-horror-filter").addEventListener("change", renderMatcherResults);
  document.getElementById("matcher-region-filter").addEventListener("change", renderMatcherResults);
  document.getElementById("btn-copy-kakao").addEventListener("click", copyKakaoCandidates);

  document.getElementById("matcher-result-tbody").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-quick-schedule]");
    if (!btn) return;
    resetScheduleForm();
    state.schedSelectedMbrIds = new Set(state.matcherSelectedMbrIds);
    setSelectedScheduleTheme(btn.dataset.quickSchedule);
    renderSchedulesTab();
    switchAdminTab("schedules");
    document.getElementById("sched-year").focus();
    showToast("선택한 테마와 인원이 모임 등록 폼에 채워졌습니다.");
  });

  // 탭 2: 선정 테마 검색 가능한 드롭다운
  const themeSearchInput = document.getElementById("sched-theme-search");
  const themeDropdown = document.getElementById("sched-theme-dropdown");

  themeSearchInput.addEventListener("focus", () => {
    renderThemeSearchDropdown("");
    themeDropdown.hidden = false;
  });

  themeSearchInput.addEventListener("input", () => {
    document.getElementById("sched-theme").value = "";
    renderThemeSearchDropdown(themeSearchInput.value);
    themeDropdown.hidden = false;
  });

  themeDropdown.addEventListener("click", (e) => {
    const item = e.target.closest("[data-pick-theme]");
    if (!item) return;
    setSelectedScheduleTheme(item.dataset.pickTheme);
    themeDropdown.hidden = true;
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#sched-theme-box")) {
      themeDropdown.hidden = true;
    }
  });

  // 탭 2: 월별 모임 관리
  document.getElementById("sched-member-chips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-sched-mbr]");
    if (!chip) return;
    const id = chip.dataset.schedMbr;
    if (state.schedSelectedMbrIds.has(id)) state.schedSelectedMbrIds.delete(id);
    else state.schedSelectedMbrIds.add(id);
    renderSchedulesTab();
  });

  document.getElementById("sched-filter-stat").addEventListener("change", renderScheduleList);
  document.getElementById("sched-filter-ym").addEventListener("change", renderScheduleList);
  document.getElementById("btn-cancel-sched-edit").addEventListener("click", resetScheduleForm);

  document.getElementById("schedule-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const actv_dt = getScheduleYearMonth();
    const thm_id = document.getElementById("sched-theme").value;
    const memo_txt = document.getElementById("sched-memo").value.trim();
    const mbr_ids = [...state.schedSelectedMbrIds];

    if (!thm_id) {
      showToast("선정 테마를 검색 목록에서 선택해 주세요.");
      themeSearchInput.focus();
      return;
    }
    if (mbr_ids.length === 0) {
      showToast("참여 인원을 1명 이상 선택해 주세요.");
      return;
    }

    try {
      if (state.editingSchdId) {
        await sbAuthedRpc("fn_admin_update_schedule", {
          p_schd_id: state.editingSchdId,
          p_actv_dt: actv_dt,
          p_thm_id: thm_id,
          p_mbr_ids: mbr_ids,
          p_memo_txt: memo_txt,
        });
        resetScheduleForm();
        await loadAdminBootstrap();
        showToast("모임 일정과 연결된 활동 기록을 수정했습니다.");
      } else {
        await sbAuthedRpc("fn_admin_create_schedule", {
          p_actv_dt: actv_dt,
          p_thm_id: thm_id,
          p_mbr_ids: mbr_ids,
          p_memo_txt: memo_txt,
        });
        resetScheduleForm();
        await loadAdminBootstrap();
        showToast("새 모임 일정이 등록되었습니다.");
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("schedule-list").addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-edit-schd]");
    if (editBtn) {
      startEditSchedule(editBtn.dataset.editSchd);
      return;
    }

    const completeBtn = e.target.closest("[data-complete-schd]");
    if (completeBtn) {
      if (!confirm("이 모임을 완료 처리하고 참여자 전원의 ESC 공식 기록에 반영할까요?")) return;
      try {
        await sbAuthedRpc("fn_admin_complete_schedule", { p_schd_id: completeBtn.dataset.completeSchd });
        await loadAdminBootstrap();
        showToast("모임 완료 및 ESC 기록 자동 반영이 완료되었습니다!");
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const delBtn = e.target.closest("[data-delete-schd]");
    if (delBtn) {
      if (!confirm("예정된 모임 일정을 삭제할까요?")) return;
      try {
        await sbAuthedRpc("fn_admin_delete_schedule", { p_schd_id: delBtn.dataset.deleteSchd });
        await loadAdminBootstrap();
        showToast("모임 일정이 삭제되었습니다.");
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  // 탭 3: 회원별 활동 조회 (회원 선택 + 수정 토글 + 필터)
  document.getElementById("inspect-mbr-id").addEventListener("change", (e) => {
    state.inspectMbrId = e.target.value;
    renderInspectThemes();
  });

  document.getElementById("inspect-edit-toggle").addEventListener("change", (e) => {
    state.inspectEditMode = e.target.checked;
    renderInspectThemes();
  });

  document.querySelectorAll("#inspect-seg-group .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#inspect-seg-group .seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.inspectFilter = btn.dataset.inspectFilter;
      renderInspectThemes();
    });
  });

  document.getElementById("inspect-horror-filter").addEventListener("change", renderInspectThemes);
  document.getElementById("inspect-region-filter").addEventListener("change", renderInspectThemes);
  document.getElementById("inspect-search").addEventListener("input", renderInspectThemes);

  document.getElementById("inspect-theme-tbody").addEventListener("click", (e) => {
    if (!state.inspectEditMode) return;
    const btn = e.target.closest("[data-inspect-toggle]");
    if (!btn || btn.disabled) return;
    toggleInspectPersonalActivity(
      btn.dataset.inspectToggle,
      btn.dataset.actvId || "",
      btn.dataset.done === "true",
      btn
    );
  });

  // 탭 4-1: 회원 관리 (조회/수정 토글)
  document.getElementById("btn-toggle-member-edit").addEventListener("click", () => {
    state.memberEditMode = !state.memberEditMode;
    renderMasterTab();
  });

  document.getElementById("add-member-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await sbAuthedRpc("fn_admin_add_member", {
        p_new_login_id: document.getElementById("new-login-id").value.trim(),
        p_new_emp_no: document.getElementById("new-emp-no").value.trim(),
        p_mbr_nm: document.getElementById("new-mbr-nm").value.trim(),
        p_admin_yn: document.getElementById("new-admin-yn").checked ? "Y" : "N",
      });
      e.target.reset();
      await loadAdminBootstrap();
      showToast("신규 회원이 추가되었습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("admin-member-tbody").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-save-member]");
    if (!btn) return;
    const mbrId = btn.dataset.saveMember;
    const row = btn.closest("tr");
    const newLoginId = row.querySelector('[data-field="login_id"]').value.trim().split("@")[0].trim().toLowerCase();
    const newEmpNo = row.querySelector('[data-field="emp_no"]').value.trim();
    try {
      await sbAuthedRpc("fn_admin_update_member", {
        p_mbr_id: mbrId,
        p_new_login_id: newLoginId,
        p_new_emp_no: newEmpNo,
        p_mbr_nm: row.querySelector('[data-field="mbr_nm"]').value.trim(),
        p_admin_yn: row.querySelector('[data-field="admin_yn"]').value,
        p_actv_yn: row.querySelector('[data-field="actv_yn"]').value,
      });
      // 운영진 본인의 아이디/사번을 바꾼 경우 현재 세션 자격증명도 즉시 갱신
      if (state.user && state.user.mbr_id === mbrId) {
        state.credentials = { loginId: newLoginId, empNo: newEmpNo };
        sessionStorage.setItem("esc_login_id", newLoginId);
        sessionStorage.setItem("esc_emp_no", newEmpNo);
      }
      await loadAdminBootstrap();
      showToast("회원 정보를 저장했습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });

  // 탭 3-2: 테마 관리 (조회/수정 토글)
  document.getElementById("btn-toggle-theme-edit").addEventListener("click", () => {
    state.themeEditMode = !state.themeEditMode;
    renderMasterTab();
  });

  document.getElementById("add-theme-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await sbAuthedRpc("fn_admin_add_theme", {
        p_rgn_nm: document.getElementById("new-rgn-nm").value.trim(),
        p_cafe_nm: document.getElementById("new-cafe-nm").value.trim(),
        p_thm_nm: document.getElementById("new-thm-nm").value.trim(),
        p_horr_yn: document.getElementById("new-horr-yn").checked ? "Y" : "N",
      });
      e.target.reset();
      await loadAdminBootstrap();
      showToast("신규 테마가 추가되었습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("admin-theme-tbody").addEventListener("click", async (e) => {
    const saveBtn = e.target.closest("[data-save-theme]");
    if (!saveBtn) return;
    const thmId = saveBtn.dataset.saveTheme;
    const row = saveBtn.closest("tr");
    const cafeNm = row.querySelector('[data-field="cafe_nm"]').value.trim();
    const thmNm = row.querySelector('[data-field="thm_nm"]').value.trim();
    if (!cafeNm || !thmNm) {
      showToast("매장명과 테마명을 입력해 주세요.");
      return;
    }
    try {
      await sbAuthedRpc("fn_admin_update_theme", {
        p_thm_id: thmId,
        p_rgn_nm: row.querySelector('[data-field="rgn_nm"]').value,
        p_cafe_nm: cafeNm,
        p_thm_nm: thmNm,
        p_horr_yn: row.querySelector('[data-field="horr_yn"]').value,
        p_use_yn: row.querySelector('[data-field="use_yn"]').value,
      });
      await loadAdminBootstrap();
      showToast("테마 정보를 저장했습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });

  // 탭 3-3: 활동 기록 보정 (ESC 선택 시 연월 필수, 개인 선택 시 연월 비활성화)
  const recTypeEl = document.getElementById("rec-type-cd");
  const recYmEl = document.getElementById("rec-ym");
  const syncRecYmState = () => {
    const isPersonal = recTypeEl.value === "PRSN";
    recYmEl.disabled = isPersonal;
    recYmEl.required = !isPersonal;
    if (isPersonal) recYmEl.value = "";
  };
  recTypeEl.addEventListener("change", syncRecYmState);
  syncRecYmState();

  document.getElementById("add-record-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const typeCd = recTypeEl.value;
    const ymVal = recYmEl.value.trim();
    if (typeCd === "CLUB" && !ymVal) {
      showToast("ESC 공식 기록은 활동 연월을 입력해 주세요.");
      recYmEl.focus();
      return;
    }
    try {
      await sbAuthedRpc("fn_admin_upsert_activity", {
        p_mbr_id: document.getElementById("rec-mbr-id").value,
        p_thm_id: document.getElementById("rec-thm-id").value,
        p_actv_type_cd: typeCd,
        p_actv_ym: typeCd === "PRSN" ? null : ymVal,
      });
      await loadAdminBootstrap();
      showToast("활동 기록과 연결된 모임 일정을 반영했습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("rec-filter-mbr").addEventListener("change", renderAdminRecords);

  document.getElementById("admin-record-tbody").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-delete-actv]");
    if (!btn) return;
    if (!confirm("이 활동 기록을 삭제할까요? (연결된 모임 참여자에서도 함께 제외됩니다)")) return;
    try {
      await sbAuthedRpc("fn_admin_delete_activity", { p_actv_id: btn.dataset.deleteActv });
      await loadAdminBootstrap();
      showToast("활동 기록과 연결된 모임 이력을 정리했습니다.");
    } catch (err) {
      showToast(err.message);
    }
  });
}

// 초기 실행 (이전 버전 localStorage 평문 사번 잔여분 정리)
bindEvents();
updateAdminHelp("matcher");
clearLegacyLocalStorage();
const savedLoginId = sessionStorage.getItem("esc_login_id");
const savedEmpNo = sessionStorage.getItem("esc_emp_no");
if (savedLoginId && savedEmpNo) {
  loginWithCredentials(savedLoginId, savedEmpNo, true);
}
