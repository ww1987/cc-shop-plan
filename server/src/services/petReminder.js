// 疫苗到期提醒（B-18）：无定时任务，用户访问宠物列表/详情时惰性扫描本用户
const db = require('../db');
const { diffDays, shanghaiToday } = require('./boarding');
const { notify } = require('./notification');

// 30/7/0 天各一次；过期后再提醒一次
const THRESHOLDS = [
  { threshold: '30', days: 30 },
  { threshold: '7', days: 7 },
  { threshold: '0', days: 0 },
];

function pickThreshold(daysLeft) {
  if (daysLeft < 0) return 'expired';
  // 取「已到达的最紧阈值」，避免一次补发多条
  for (const item of THRESHOLDS) {
    if (daysLeft <= item.days) return item.threshold;
  }
  return null;
}

function buildMessage(pet, daysLeft, threshold) {
  if (threshold === 'expired') {
    return {
      title: '疫苗已过期',
      body: `「${pet.name}」的疫苗已于 ${pet.vaccinated_until} 过期，暂不可预约寄养，请及时补种。`,
    };
  }
  if (threshold === '0') {
    return {
      title: '疫苗今天到期',
      body: `「${pet.name}」的疫苗今天（${pet.vaccinated_until}）到期，请及时补种以免影响预约。`,
    };
  }
  return {
    title: '疫苗即将到期',
    body: `「${pet.name}」的疫苗将于 ${daysLeft} 天后到期（${pet.vaccinated_until}），请及时补种。`,
  };
}

/**
 * 扫描单个用户的宠物并写入疫苗提醒。
 * 扫描失败只记日志，不阻塞宠物列表等主请求。
 */
async function scanForUser(userId, tx = db) {
  try {
    const today = shanghaiToday();
    const pets = await tx.all(
      'SELECT id, name, vaccinated_until FROM pets WHERE user_id = ?',
      [userId]
    );
    for (const pet of pets) {
      const daysLeft = diffDays(today, String(pet.vaccinated_until));
      const threshold = pickThreshold(daysLeft);
      if (!threshold) continue;
      const message = buildMessage({ ...pet, vaccinated_until: String(pet.vaccinated_until) }, daysLeft, threshold);
      await notify(tx, {
        userId,
        type: 'vaccine_expiring',
        title: message.title,
        body: message.body,
        refType: 'pet',
        refId: pet.id,
        dedupeKey: `pet:${pet.id}:vaccine:${pet.vaccinated_until}:${threshold}`,
      });
    }
  } catch (error) {
    console.error(`[pet-reminder] 扫描失败（user=${userId}）：${error.message}`);
  }
}

// 宠物出参的到期状态（供前端徽标使用）
function vaccineStatus(vaccinatedUntil, today = shanghaiToday()) {
  const daysLeft = diffDays(today, String(vaccinatedUntil));
  let status = 'valid';
  if (daysLeft < 0) status = 'expired';
  else if (daysLeft <= 7) status = 'expiring';
  return { status, days_left: daysLeft };
}

module.exports = { scanForUser, vaccineStatus, pickThreshold };
