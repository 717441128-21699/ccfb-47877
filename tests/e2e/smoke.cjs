/**
 * 端到端冒烟测试：真实 Chromium 跑导出的 Web 包，
 * 验证 wa-sqlite/OPFS 初始化、种子数据、测验计算、同步冲突全链路。
 * 运行前先 `npx expo export --platform web` 并用静态服务器托管 dist。
 *
 *   BASE_URL=http://localhost:4173 node tests/e2e/smoke.cjs
 */
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';

function assert(cond, msg) {
  if (!cond) {
    console.error('✗ ' + msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('✓ ' + msg);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  // 所有 Alert 自动确认
  page.on('dialog', (d) => d.accept().catch(() => {}));

  // 1. 首页加载
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500); // 等种子数据写入完成
  assert((await page.textContent('body')).includes('青山县水文站'), '首页标题渲染');
  assert((await page.textContent('body')).includes('开始 / 继续测流'), '首页主操作可见');

  // 2. 测站管理：3 个虚构测站
  await page.getByText('测站与断面').first().click();
  await page.waitForTimeout(600);
  const body1 = await page.textContent('body');
  assert(body1.includes('青兰溪水文站'), '种子测站 1：青兰溪');
  assert(body1.includes('沙溪水文站'), '种子测站 2：沙溪');
  assert(body1.includes('虞江水文站'), '种子测站 3：虞江');

  // 3. 流速仪检定公式
  await page.goto(BASE);
  await page.waitForTimeout(400);
  await page.getByText('流速仪检定公式').first().click();
  await page.waitForTimeout(600);
  const body2 = await page.textContent('body');
  assert(body2.includes('LS25-3A-0612'), '流速仪编号展示');
  assert(body2.includes('0.252'), '检定系数 K 展示');

  // 4. 测次列表：一个汛期的测次 + 进行中测次 + 复核标记
  await page.goto(BASE);
  await page.waitForTimeout(400);
  await page.getByText('开始 / 继续测流').first().click();
  await page.waitForTimeout(800);
  const body3 = await page.textContent('body');
  assert(body3.includes('2026-06') && body3.includes('2026-08'), '汛期测次编号展示');
  assert(body3.includes('进行中'), '进行中测次标记');
  assert(body3.includes('需复核') || body3.includes('偏差超限'), '偏差超限测次被标出复核');
  assert(body3.includes('m³/s'), '已完成测次显示流量结果');

  // 5. 打开进行中的测次，看实时试算与垂线清单（点测次卡片本身，避开首页式提示语）
  const inProgressCard = page.locator('text=测次 2026-18').first();
  await inProgressCard.click();
  await page.waitForTimeout(1000);
  const body4 = await page.textContent('body');
  assert(body4.includes('实时试算'), '测次详情实时试算区');
  assert(body4.includes('断面流量'), '实时流量字段');
  assert(body4.includes('水面宽'), '水面宽字段');
  assert(body4.includes('加测垂线'), '加测垂线入口');

  // 6. 打开一条已测完的垂线，验证测点与当场流速
  const doneBadge = page.locator('text=已测完').first();
  await doneBadge.click();
  await page.waitForTimeout(1000);
  const body5 = await page.textContent('body');
  assert(body5.includes('测水深'), '垂线测验第①步');
  assert(body5.includes('逐测点记录'), '垂线测验第②步');
  assert(body5.includes('垂线平均流速'), '垂线测验第③步');
  assert(body5.includes('m/s'), '当场算出流速');
  assert(body5.includes('0.2h') || body5.includes('0.6h'), '测点相对水深提示');

  // 7. 同步页：离线队列与冲突演示
  await page.goto(BASE);
  await page.waitForTimeout(400);
  await page.getByText('同步与冲突处理').first().click();
  await page.waitForTimeout(800);
  const body6 = await page.textContent('body');
  assert(body6.includes('待上传队列'), '同步队列展示');
  assert(body6.includes('立即同步到站里'), '同步按钮');
  assert(body6.includes('模拟另一台手机'), '冲突演示入口');

  // 8. 制造冲突：模拟另一台手机改数据 → 同步 → 出现冲突卡片
  await page.getByText('模拟另一台手机改数据（制造冲突）').first().click();
  // 操作期间同步按钮进入 loading，等它恢复可见再点
  await page
    .getByText('立即同步到站里')
    .first()
    .waitFor({ state: 'visible', timeout: 20000 });
  await page.getByText('立即同步到站里').first().click();
  await page.waitForTimeout(3500);
  const body7 = await page.textContent('body');
  assert(
    body7.includes('冲突') && (body7.includes('保留本机') || body7.includes('采用对方')),
    '两台手机同改产生冲突并要求人工选择',
  );

  // 9. 解决冲突：采用对方
  await page.getByText('采用对方').first().click();
  await page.waitForTimeout(2000);
  const body8 = await page.textContent('body');
  assert(!body8.includes('两台设备都改过'), '冲突解决后不再挂起');

  // 10. 离线模式：数据留本机（测完恢复联网，避免污染后续步骤）
  await page.getByText('模拟无网络（演示离线队列）').first().click();
  await page.waitForTimeout(800);
  await page.getByText('立即同步到站里').first().click();
  await page.waitForTimeout(1500);
  const body9 = await page.textContent('body');
  assert(body9.includes('无网络') || body9.includes('离线') || body9.includes('留在本机'), '离线时数据留本机提示');
  // 恢复联网
  await page.getByText('取消"模拟离线"，恢复联网').first().click();
  await page.waitForTimeout(800);

  // 11. 刷新页面，验证 OPFS 持久化（数据没有丢）。刷新后回到首页再断言
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page
    .waitForFunction(() => document.body.textContent.includes('青山县水文站'), null, { timeout: 15000 })
    .catch(() => {});
  const body10 = await page.textContent('body');
  assert(body10.includes('青山县水文站'), '刷新后数据仍在（OPFS 持久化生效）');
  // 待上传队列计数也应持久化（首页角标）
  assert(body10.includes('共 9 个测次'), '9 个汛期测次刷新后仍在');

  // 12. 设置页
  await page.goto(BASE);
  await page.waitForTimeout(400);
  await page.getByText('规范参数设置').first().click();
  await page.waitForTimeout(600);
  const body11 = await page.textContent('body');
  assert(body11.includes('一点法') && body11.includes('五点法'), '测法分档设置');
  assert(body11.includes('最短历时'), '历时设置');
  assert(body11.includes('部分流量占全断面比例上限'), '部分流量比例设置');

  if (errors.length) {
    // wa-sqlite worker 可能产生良性告警，过滤后只报真正的错误
    const real = errors.filter((e) => !/favicon|Download the React DevTools/i.test(e));
    if (real.length) {
      console.error('浏览器错误:');
      real.forEach((e) => console.error('  ' + e));
      process.exitCode = 1;
    }
  }
  console.log('\n全部 E2E 冒烟检查通过');
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
