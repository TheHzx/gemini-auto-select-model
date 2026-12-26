// ==UserScript==
// @name         Gemini 自动选择默认模型与思考强度
// @namespace    https://gemini.google.com/
// @version      1.0.0
// @description  打开网页版 Gemini 或新建对话时，自动切换至指定的模型与思考强度（Thinking level）
// @match        https://gemini.google.com/*
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ==================== 用户配置区 ====================
  const CONFIG = {
    // 目标模型名称（支持部分匹配，不区分大小写）
    // 常见值：'Auto', 'Helium', 'Neon', 'Argon', 'Carbon'（Ultra）
    targetModel: 'Argon',

    // 目标思考强度（支持中英文别名数组，命中其一即可；若不需要调整请设为 null）
    // 常见档位：['低', 'Low'] / ['中', 'Medium'] / ['高', 'High']
    targetThinking: ['高', 'High'],

    // 仅在新建空白对话页面（/app）触发，避免打开历史对话时强行切模型
    onlyOnNewChat: true,

    // 调试模式：设为 true 后可在浏览器控制台 (F12 -> Console) 查看匹配日志
    debug: false,

    // 等待页面元素渲染的最大超时时间（毫秒）
    timeoutMs: 10000,
  };
  // ====================================================

  // 用于识别当前模型切换按钮的已知关键词
  const KNOWN_MODEL_KEYWORDS = [
    'auto', '自动', 'helium', 'neon', 'argon', 'carbon',
    'pro', 'flash', 'thinking', 'gemini', 'fast', '快速', '思考'
  ];

  // 用于识别思考强度按钮的已知关键词
  const KNOWN_THINKING_KEYWORDS = [
    '思考', 'thinking', 'reasoning', '推理',
    '低', '中', '高', 'low', 'medium', 'high', 'minimal', 'max'
  ];

  let isApplying = false;
  let lastAppliedUrl = '';

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[Gemini Auto-Select]', ...args);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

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

  function getAriaText(el) {
    return [
      el?.getAttribute('aria-label') || '',
      el?.getAttribute('data-test-id') || '',
      el?.getAttribute('mattooltip') || '',
    ].join(' ').toLowerCase();
  }

  function isNewChatUrl(pathname = location.pathname) {
    // 匹配 /app、/app/、/u/0/app、/u/1/app/ 等新对话路径
    return /^(\/u\/\d+)?\/app\/?$/.test(pathname);
  }

  // 轮询等待满足条件的元素出现
  async function waitFor(finderFn, timeout = CONFIG.timeoutMs, interval = 250) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const result = finderFn();
      if (result) return result;
      await sleep(interval);
    }
    return null;
  }

  // 触发关闭菜单（防止未命中时弹窗卡在屏幕上）
  function pressEscape() {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
    );
  }

  // 1. 查找“模型选择器”触发按钮
  function findModelTriggerButton() {
    // 优先尝试常见的测试标识选择器
    const prioritySelectors = [
      '[data-test-id*="bard-mode"] button',
      'bard-mode-switcher button',
      'button[data-test-id*="model"]',
    ];
    for (const sel of prioritySelectors) {
      const btn = document.querySelector(sel);
      if (isVisible(btn)) return btn;
    }

    // 回退方案：扫描可见的菜单触发按钮，通过文案或 aria-label 判断
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return buttons.find((btn) => {
      const text = normalizeText(btn).toLowerCase();
      const aria = getAriaText(btn);
      const hasPopup = btn.getAttribute('aria-haspopup') === 'menu' || btn.getAttribute('aria-haspopup') === 'listbox';
      const looksLikeModelAria = aria.includes('model') || aria.includes('模式') || aria.includes('模型');
      const looksLikeModelText = text.length > 0 && text.length < 40 &&
        KNOWN_MODEL_KEYWORDS.some((kw) => text.includes(kw));

      return looksLikeModelAria || (hasPopup && looksLikeModelText);
    }) || null;
  }

  // 2. 查找当前打开的弹层菜单中的所有可选项
  function getOpenMenuItems() {
    const containers = document.querySelectorAll(
      '.cdk-overlay-container, [role="menu"], [role="listbox"], .mat-mdc-menu-panel'
    );
    const items = [];
    containers.forEach((container) => {
      const candidates = container.querySelectorAll(
        '[role="menuitem"], [role="menuitemradio"], [role="option"], button, .mat-mdc-menu-item'
      );
      candidates.forEach((el) => {
        if (isVisible(el)) items.push(el);
      });
    });
    return items;
  }

  // 根据关键词数组在菜单项中精确/模糊匹配目标
  function findMatchingMenuItem(targets) {
    const targetList = (Array.isArray(targets) ? targets : [targets]).map((t) => t.toLowerCase());
    const items = getOpenMenuItems();

    // 第一轮：优先匹配主标题或整行文本严格包含
    for (const item of items) {
      const text = normalizeText(item).toLowerCase();
      if (!text) continue;
      // 拆出第一行主标签，避免误匹配描述文案里的词
      const firstLine = (item.innerText || '').split('\n')[0].trim().toLowerCase();
      if (targetList.some((t) => firstLine === t || firstLine.includes(t))) {
        return item;
      }
    }

    // 第二轮：宽松匹配完整文本或 aria-label
    for (const item of items) {
      const combined = `${normalizeText(item)} ${getAriaText(item)}`.toLowerCase();
      if (targetList.some((t) => combined.includes(t))) {
        return item;
      }
    }
    return null;
  }

  // 3. 查找“思考强度（Thinking level）”触发按钮
  function findThinkingTriggerButton(modelBtn) {
    const prioritySelectors = [
      'button[data-test-id*="thinking"]',
      'button[aria-label*="Thinking" i]',
      'button[aria-label*="思考"]',
    ];
    for (const sel of prioritySelectors) {
      const btn = document.querySelector(sel);
      if (isVisible(btn) && btn !== modelBtn) return btn;
    }

    // 回退方案：在输入区附近查找带有思考/档位文案的按钮
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(
      (el) => isVisible(el) && el !== modelBtn
    );
    return buttons.find((btn) => {
      const text = normalizeText(btn).toLowerCase();
      const aria = getAriaText(btn);
      if (aria.includes('thinking') || aria.includes('思考') || aria.includes('reasoning')) {
        return true;
      }
      const hasPopup = btn.getAttribute('aria-haspopup') === 'menu' || btn.getAttribute('aria-haspopup') === 'listbox';
      return hasPopup && text.length > 0 && text.length < 25 &&
        KNOWN_THINKING_KEYWORDS.some((kw) => text.includes(kw));
    }) || null;
  }

  // 主流程：应用默认模型与思考强度
  async function applyDefaults(force = false) {
    if (isApplying) return;
    if (!force && CONFIG.onlyOnNewChat && !isNewChatUrl()) {
      log('当前为历史对话页，跳过自动切换:', location.pathname);
      return;
    }

    isApplying = true;
    try {
      log('开始等待模型选择器加载...');
      const modelBtn = await waitFor(findModelTriggerButton);
      if (!modelBtn) {
        log('超时：未找到模型选择器按钮。');
        return;
      }

      const currentModelText = normalizeText(modelBtn).toLowerCase();
      log('检测到模型按钮，当前文案:', currentModelText);

      // Step 1: 切换模型
      if (CONFIG.targetModel && !currentModelText.includes(CONFIG.targetModel.toLowerCase())) {
        modelBtn.click();
        const modelItem = await waitFor(() => findMatchingMenuItem(CONFIG.targetModel), 3000, 150);
        if (modelItem) {
          log('点击目标模型:', normalizeText(modelItem));
          modelItem.click();
          await sleep(450); // 等待 UI 重新渲染思考强度控件
        } else {
          log('菜单中未找到目标模型:', CONFIG.targetModel);
          pressEscape();
          await sleep(200);
        }
      } else {
        log('当前已是目标模型，跳过模型切换。');
      }

      // Step 2: 切换思考强度
      if (CONFIG.targetThinking && CONFIG.targetThinking.length > 0) {
        const thinkingBtn = await waitFor(() => findThinkingTriggerButton(modelBtn), 3000, 200);
        if (!thinkingBtn) {
          log('未检测到独立的思考强度按钮（可能当前模型不支持手动调节，或位于模型菜单内部）。');
          return;
        }

        const currentThinkingText = normalizeText(thinkingBtn).toLowerCase();
        const targets = CONFIG.targetThinking.map((t) => t.toLowerCase());
        log('检测到思考强度按钮，当前文案:', currentThinkingText);

        if (!targets.some((t) => currentThinkingText.includes(t))) {
          thinkingBtn.click();
          const thinkingItem = await waitFor(() => findMatchingMenuItem(CONFIG.targetThinking), 3000, 150);
          if (thinkingItem) {
            log('点击目标思考强度:', normalizeText(thinkingItem));
            thinkingItem.click();
          } else {
            log('菜单中未找到目标思考强度:', CONFIG.targetThinking);
            pressEscape();
          }
        } else {
          log('当前已是目标思考强度，跳过切换。');
        }
      }

      lastAppliedUrl = location.href;
    } finally {
      isApplying = false;
    }
  }

  // 监听 SPA 路由跳转（如点击“发起新对话”或浏览器前进/后退）
  function hookSpaNavigation() {
    const onRouteChange = () => {
      if (location.href !== lastAppliedUrl && isNewChatUrl()) {
        log('检测到路由切换至新对话:', location.href);
        setTimeout(() => applyDefaults(false), 400);
      }
    };

    const rawPushState = history.pushState;
    history.pushState = function (...args) {
      const ret = rawPushState.apply(this, args);
      onRouteChange();
      return ret;
    };

    const rawReplaceState = history.replaceState;
    history.replaceState = function (...args) {
      const ret = rawReplaceState.apply(this, args);
      onRouteChange();
      return ret;
    };

    window.addEventListener('popstate', onRouteChange);

    // 兼容部分情况下已经在 /app 页内点击“新对话”但 URL 未变的情况
    document.addEventListener('click', (e) => {
      const newChatBtn = e.target?.closest?.('a, button');
      if (!newChatBtn) return;
      const aria = getAriaText(newChatBtn);
      const text = normalizeText(newChatBtn).toLowerCase();
      if (aria.includes('new chat') || aria.includes('新对话') || text === '新对话' || text === 'new chat') {
        lastAppliedUrl = '';
        setTimeout(() => applyDefaults(false), 600);
      }
    }, true);
  }

  // 在 Tampermonkey 插件菜单里添加一个手动触发入口
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('立即应用默认模型与思考强度', () => applyDefaults(true));
  }

  hookSpaNavigation();
  applyDefaults(false);
})();
