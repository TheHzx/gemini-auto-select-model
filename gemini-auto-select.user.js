// ==UserScript==
// @name         Gemini 自动选择默认模型与思考强度 (Base UI 适配版)
// @namespace    https://gemini.google.com/
// @version      2.0.0
// @description  精准适配 data-test-id="bard-mode-menu-button"，打开或新建对话时自动切换模型与思考强度
// @match        https://gemini.google.com/*
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ==================== 用户配置区 ====================
  const CONFIG = {
    // 目标模型名称（对应第一个 <bdi> 里的文案，不区分大小写）
    // 例如：'Auto', 'Helium', 'Neon', 'Argon', 'Carbon'
    targetModel: 'Neon',

    // 目标思考强度（对应第二个 <bdi> 里的文案；不需要设置思考强度时填 null）
    // 例如：['低', 'Low'] / ['中', 'Medium'] / ['高', 'High']
    targetThinking: ['高', 'High'],

    // 仅在新建空白对话页（/app）触发，避免打开历史记录时误切
    onlyOnNewChat: true,

    // 调试日志：若思考强度未命中，设为 true 后按 F12 查看 Console 输出的菜单结构
    debug: false,

    // 等待按钮出现的最大时间（毫秒）
    timeoutMs: 10000,
  };
  // ====================================================

  const MODEL_BTN_SELECTOR = 'button[data-test-id="bard-mode-menu-button"]';

  let isApplying = false;
  let lastAppliedUrl = '';

  function log(...args) {
    if (CONFIG.debug) console.log('[Gemini Auto-Select]', ...args);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function normalizeText(el) {
    return (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function isNewChatUrl(pathname = location.pathname) {
    return /^(\/u\/\d+)?\/app\/?$/.test(pathname);
  }

  async function waitFor(finderFn, timeout = CONFIG.timeoutMs, interval = 200) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const res = finderFn();
      if (res) return res;
      await sleep(interval);
    }
    return null;
  }

  // 直接从按钮内的 <bdi> 和 aria-label 读取当前已选模型与思考强度
  function getCurrentState(btn) {
    const bdis = Array.from(btn.querySelectorAll('bdi'))
      .map((el) => normalizeText(el))
      .filter(Boolean);
    return {
      model: bdis[0] || '',
      thinking: bdis[1] || '',
      ariaLabel: btn.getAttribute('aria-label') || '',
    };
  }

  function isModelMatched(state) {
    if (!CONFIG.targetModel) return true;
    const target = CONFIG.targetModel.toLowerCase();
    return (
      state.model.toLowerCase() === target ||
      state.model.toLowerCase().includes(target)
    );
  }

  function isThinkingMatched(state) {
    if (!CONFIG.targetThinking || CONFIG.targetThinking.length === 0) return true;
    const targets = CONFIG.targetThinking.map((t) => t.toLowerCase());
    const current = state.thinking.toLowerCase();
    if (current) {
      return targets.includes(current);
    }
    // 兜底：若没有第二个 <bdi>，按词边界检查 aria-label（如 "已选模型：Neon 高"）
    const tokens = state.ariaLabel.toLowerCase().split(/[\s：:]+/).filter(Boolean);
    return targets.some((t) => tokens.includes(t));
  }

  // 兼容 React / Base UI 的点击触发
  function triggerClick(el) {
    el.focus?.();
    el.click();
  }

  function triggerPointerHover(el) {
    const rect = el.getBoundingClientRect();
    const opts = {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      pointerType: 'mouse',
    };
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false }));
    el.dispatchEvent(new MouseEvent('mouseover', opts));
    el.dispatchEvent(new MouseEvent('mouseenter', { ...opts, bubbles: false }));
    el.focus?.();
  }

  function pressEscape() {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
    );
  }

  // 获取所有当前可见的 Base UI 弹层菜单容器（按 DOM 顺序，后出现的通常为子菜单）
  function getVisibleMenus(triggerBtn) {
    const set = new Set();

    // 1. 优先通过 aria-controls 精确关联
    const controlsId = triggerBtn?.getAttribute('aria-controls');
    if (controlsId) {
      const controlled = document.getElementById(controlsId);
      if (isVisible(controlled)) set.add(controlled);
    }

    // 2. 扫描所有可见的菜单 / 列表 / 单选弹层
    document
      .querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"][data-open]')
      .forEach((el) => {
        if (isVisible(el)) set.add(el);
      });

    return Array.from(set);
  }

  // 确保主菜单已打开
  async function ensureMenuOpen(btn) {
    if (btn.getAttribute('aria-expanded') === 'true' && getVisibleMenus(btn).length > 0) {
      return true;
    }
    triggerClick(btn);
    let opened = await waitFor(
      () => btn.getAttribute('aria-expanded') === 'true' || getVisibleMenus(btn).length > 0,
      1500,
      100
    );
    if (opened) return true;

    // 回退：部分 Base UI 触发器依赖 pointerdown
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse' }));
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    btn.click();

    opened = await waitFor(
      () => btn.getAttribute('aria-expanded') === 'true' || getVisibleMenus(btn).length > 0,
      1500,
      100
    );
    return Boolean(opened);
  }

  // 收集当前可见菜单中的所有可交互项（优先从最内层/最新打开的子菜单开始找）
  function getMenuInteractiveItems(triggerBtn) {
    const menus = getVisibleMenus(triggerBtn).reverse();
    const items = [];
    const seen = new Set();

    for (const menu of menus) {
      const candidates = menu.querySelectorAll(
        '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="radio"], [role="tab"], button'
      );
      candidates.forEach((el) => {
        if (isVisible(el) && !seen.has(el)) {
          seen.add(el);
          items.push(el);
        }
      });
    }
    return items;
  }

  // 精确匹配菜单项，避免“高/中/低”误匹配到长段描述文案里
  function findMenuItem(triggerBtn, targets, strictMode = false) {
    const targetList = (Array.isArray(targets) ? targets : [targets]).map((t) => t.toLowerCase());
    const items = getMenuInteractiveItems(triggerBtn);

    if (CONFIG.debug) {
      log(
        '当前菜单候选项:',
        items.map((el) => ({
          role: el.getAttribute('role') || el.tagName,
          text: normalizeText(el),
          aria: el.getAttribute('aria-label'),
          hasPopup: el.getAttribute('aria-haspopup'),
        }))
      );
    }

    // 第一轮：精确匹配主标题（第一行文本、子 <bdi>/<span>、或整段文本完全相等）
    for (const item of items) {
      const firstLine = (item.innerText || '').split('\n')[0].trim().toLowerCase();
      const fullText = normalizeText(item).toLowerCase();
      const aria = (item.getAttribute('aria-label') || '').trim().toLowerCase();
      const childLabels = Array.from(item.querySelectorAll('bdi, span'))
        .map((el) => normalizeText(el).toLowerCase())
        .filter(Boolean);

      if (
        targetList.some(
          (t) =>
            firstLine === t ||
            fullText === t ||
            aria === t ||
            childLabels.includes(t)
        )
      ) {
        return item;
      }
    }

    // 第二轮：严格模式下（如匹配单字“低/中/高”）只允许按词边界匹配，不匹配描述段落
    if (strictMode) {
      for (const item of items) {
        const firstLine = (item.innerText || '').split('\n')[0].trim().toLowerCase();
        const tokens = firstLine.split(/[\s\-·•:：()（）]+/).filter(Boolean);
        if (targetList.some((t) => tokens.includes(t))) {
          return item;
        }
      }
      return null;
    }

    // 非严格模式（匹配模型名）：允许第一行包含目标关键词
    for (const item of items) {
      const firstLine = (item.innerText || '').split('\n')[0].trim().toLowerCase();
      if (targetList.some((t) => firstLine.includes(t))) {
        return item;
      }
    }
    return null;
  }

  async function applyDefaults(force = false) {
    if (isApplying) return;
    if (!force && CONFIG.onlyOnNewChat && !isNewChatUrl()) {
      log('历史对话页，跳过:', location.pathname);
      return;
    }

    isApplying = true;
    try {
      const btn = await waitFor(() => {
        const el = document.querySelector(MODEL_BTN_SELECTOR);
        return isVisible(el) ? el : null;
      });

      if (!btn) {
        log('超时：未找到模型选择按钮:', MODEL_BTN_SELECTOR);
        return;
      }

      let state = getCurrentState(btn);
      log('初始状态:', state);

      if (isModelMatched(state) && isThinkingMatched(state)) {
        log('模型与思考强度均已符合目标，无需操作。');
        lastAppliedUrl = location.href;
        return;
      }

      // 打开菜单
      const opened = await ensureMenuOpen(btn);
      if (!opened) {
        log('未能成功展开模型菜单。');
        return;
      }
      await sleep(200);

      // Step 1: 切换模型
      if (!isModelMatched(state)) {
        const modelItem = await waitFor(() => findMenuItem(btn, CONFIG.targetModel, false), 2000, 100);
        if (modelItem) {
          log('命中模型项:', normalizeText(modelItem));
          const isSubmenuTrigger = modelItem.getAttribute('aria-haspopup') === 'menu';
          if (isSubmenuTrigger && CONFIG.targetThinking) {
            // 若模型项本身是二级菜单触发器，先悬停/点击展开子菜单
            triggerPointerHover(modelItem);
            triggerClick(modelItem);
            await sleep(300);
          } else {
            triggerClick(modelItem);
            await sleep(350);
          }
        } else {
          log('菜单中未找到目标模型:', CONFIG.targetModel);
        }
      }

      // 重新检查状态（如果刚刚选模型时已经顺带处于目标思考强度，直接结束）
      state = getCurrentState(btn);
      log('模型处理后状态:', state);

      // Step 2: 切换思考强度
      if (!isThinkingMatched(state)) {
        // 如果点击模型后菜单自动收起了，先重新打开
        if (getVisibleMenus(btn).length === 0) {
          await ensureMenuOpen(btn);
          await sleep(200);
        }

        const thinkingTargets = CONFIG.targetThinking.map(t => t.trim().toLowerCase());
      const matchesThinking = el => [normalizeText(el), el.getAttribute('aria-label') || '', ...Array.from(el.querySelectorAll('bdi, span'), normalizeText)].some(label => thinkingTargets.includes(label.trim().toLowerCase()));
      const thinkingEntry = getMenuInteractiveItems(btn).find(el => el.getAttribute('role') === 'menuitem' && el.getAttribute('aria-haspopup') === 'menu' && /思考等级|thinking level/i.test(normalizeText(el)));
      if (thinkingEntry) { triggerPointerHover(thinkingEntry); await sleep(300); }
      if (thinkingEntry && thinkingEntry.getAttribute('aria-expanded') !== 'true') { triggerClick(thinkingEntry); await sleep(300); }
      const submenuId = thinkingEntry && thinkingEntry.getAttribute('aria-controls');
      const submenu = submenuId && document.getElementById(submenuId);
      const radios = submenu && isVisible(submenu) ? Array.from(submenu.querySelectorAll('[role="menuitemradio"]')) : thinkingEntry ? [] : getMenuInteractiveItems(btn).filter(el => el.getAttribute('role') === 'menuitemradio');
      const thinkingItem = radios.find(matchesThinking);
      if (thinkingItem && thinkingItem.getAttribute('aria-checked') !== 'true') { triggerClick(thinkingItem); await sleep(250); }
      if (thinkingItem) log('思考强度选项:', normalizeText(thinkingItem));
      else log('未找到目标思考强度选项:', CONFIG.targetThinking);

    }

      // 收尾：若菜单仍处于展开状态，按 Esc 关闭
      if (btn.getAttribute('aria-expanded') === 'true' || getVisibleMenus(btn).length > 0) {
        pressEscape();
      }

      log('最终状态:', getCurrentState(btn));
      lastAppliedUrl = location.href;
    } finally {
      isApplying = false;
    }
  }

  function hookSpaNavigation() {
    const onRouteChange = () => {
      if (location.href !== lastAppliedUrl && isNewChatUrl()) {
        setTimeout(() => applyDefaults(false), 400);
      }
    };

    for (const method of ['pushState', 'replaceState']) {
      const raw = history[method];
      history[method] = function (...args) {
        const ret = raw.apply(this, args);
        onRouteChange();
        return ret;
      };
    }

    window.addEventListener('popstate', onRouteChange);

    // 兼容在 /app 页内点击“新对话”按钮
    document.addEventListener(
      'click',
      (e) => {
        const target = e.target?.closest?.('a, button');
        if (!target) return;
        const label = `${target.getAttribute('aria-label') || ''} ${normalizeText(target)}`.toLowerCase();
        if (label.includes('new chat') || label.includes('新对话') || label.includes('发起新对话')) {
          lastAppliedUrl = '';
          setTimeout(() => applyDefaults(false), 600);
        }
      },
      true
    );
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('立即应用默认模型与思考强度', () => applyDefaults(true));
    GM_registerMenuCommand('打印当前展开菜单的 DOM（调试用）', () => {
      const btn = document.querySelector(MODEL_BTN_SELECTOR);
      const menus = getVisibleMenus(btn);
      console.log('[Gemini Auto-Select] 可见菜单 HTML:', menus.map((m) => m.outerHTML));
    });
  }

  hookSpaNavigation();
  applyDefaults(false);
})();
