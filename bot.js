import { Markup, Telegraf } from "telegraf";
import dotenv from "dotenv";
import prisma from "./db/db.js";
import bcrypt from "bcrypt";

dotenv.config();

// ======== CONFIGS =========
const BOT_TOKEN = process.env.BOT_TOKEN;
const SUPER_ADMIN_ID = Number(process.env.SUPER_ADMIN_ID) || 6846125638; // env ga qo'yib qo'ysang yaxshi

if (!BOT_TOKEN) {
  console.error("❌ BOT_TOKEN topilmadi! .env ga yozing!");
  process.exit(1);
}

// ======== PLANS =========
const basePrice = 8.99;

const plans = [
  {
    id: "1",
    name: "1 oylik",
    price: basePrice,
    oldPrice: 10.99,
    discount: 20,
    duration: "1 oy",
    limit: 300,
    branch: 4,
    type: "MONTHLY",
    popular: true,
  },
  {
    id: "2",
    name: "3 oylik",
    price: 24.99,
    oldPrice: basePrice * 3,
    discount: Math.round(((basePrice * 3 - 24.99) / (basePrice * 3)) * 100),
    duration: "3 oy",
    limit: 500,
    branch: 6,
    type: "THREE_MONTHS",
  },
  {
    id: "3",
    name: "6 oylik",
    price: 44.99,
    oldPrice: basePrice * 6,
    discount: Math.round(((basePrice * 6 - 44.99) / (basePrice * 6)) * 100),
    duration: "6 oy",
    limit: 1000,
    branch: 10,
    type: "SIX_MONTHS",
    highlight: true,
  },
  {
    id: "4",
    name: "1 yillik",
    price: 78.99,
    oldPrice: basePrice * 12,
    discount: Math.round(((basePrice * 12 - 78.99) / (basePrice * 12)) * 100),
    duration: "12 oy",
    limit: 2000,
    branch: 12,
    type: "YEARLY",
    bestValue: true,
  },
];

// ======== BOT & STORAGE =========
const bot = new Telegraf(BOT_TOKEN);
const sessions = {};           // user session (login jarayoni)
const pendingPayments = {};    // chek + plan saqlash (MUHIM!)

function setSession(id, data) {
  sessions[id] = { ...data, lastActivity: Date.now() };
}

function getSession(id) {
  return sessions[id];
}

function clearSession(id) {
  delete sessions[id];
}

function showPlans(ctx) {
  const buttons = plans.map((p) =>
    Markup.button.callback(`${p.name} — ${p.price}$`, `plan_${p.id}`)
  );

  ctx.reply("📦 Quyidagi abonentlardan birini tanlang:", {
    reply_markup: { inline_keyboard: buttons.map((b) => [b]) },
  });
}

// ======== BOT COMMANDS =========
bot.start(async (ctx) => {
  const tgId = String(ctx.from.id);

  const admin = await prisma.admin.findUnique({
    where: { tgId },
    include: { subscription: true },
  });

  if (admin) {
    if (!admin.subscription || new Date(admin.subscription.expiresAt) < new Date()) {
      return showPlans(ctx);
    }

    return ctx.reply(
      `🎉 Xush kelibsiz, ${admin.name}!\n\n` +
      `📅 Abonent muddati: ${admin.subscription.expiresAt.toLocaleDateString("uz-UZ")}\n` +
      `✅ Qolgan testlar: ${admin.subscription.limit}\n` +
      `🔥 Bo'limlar: ${admin.subscription.subjectLimit}\n\n` +
      `Yana nima buyurasiz, boss? 😎`
    );
  }

  ctx.reply(
    "👋 Assalomu alaykum!\nAdmin panelga kirish uchun loggingiz:",
    Markup.inlineKeyboard([[Markup.button.callback("🔐 Kirish", "login_start")]])
  );
});

// ======== LOGIN FLOW =========
bot.action("login_start", (ctx) => {
  setSession(ctx.from.id, { step: "email" });
  ctx.reply("📧 Email manzilingizni yuboring:");
});

bot.on("text", async (ctx) => {
  const session = getSession(ctx.from.id);
  if (!session) return;

  if (session.step === "email") {
    const email = ctx.message.text.trim();
    const admin = await prisma.admin.findUnique({ where: { email } });

    if (!admin) return ctx.reply("❌ Bunday email topilmadi.");

    session.admin = admin;
    session.step = "password";
    setSession(ctx.from.id, session);

    return ctx.reply("✅ Email topildi! Endi parolni yuboring:");
  }

  if (session.step === "password") {
    const valid = await bcrypt.compare(ctx.message.text, session.admin.password);
    if (!valid) return ctx.reply("❌ Parol noto'g'ri!");

    await prisma.admin.update({
      where: { id: session.admin.id },
      data: { tgId: String(ctx.from.id) },
    });

    clearSession(ctx.from.id);
    ctx.reply(`🔥 Xush kelibsiz, ${session.admin.name}! Admin panel ochiq 🚀`);

    const currentSub = await prisma.subscription.findUnique({
      where: { adminId: session.admin.id },
    });

    if (!currentSub || new Date(currentSub.expiresAt) < new Date()) {
      return showPlans(ctx);
    }

    ctx.reply(`📅 Sizning abonentingiz faol: ${currentSub.expiresAt.toLocaleDateString("uz-UZ")}`);
  }
});

// ======== PLAN SELECTION =========
plans.forEach((plan) => {
  bot.action(`plan_${plan.id}`, async (ctx) => {
    await ctx.answerCbQuery();
    setSession(ctx.from.id, { step: "waiting_receipt", plan });

    await ctx.replyWithMarkdownV2(
      `*💳 To'lov summasi:* \`${plan.price}$\`\n` +
      `*💰 Karta raqami:* \`9860 1606 0276 1381\`\n\n` +
      `To'lov qiling va *chek rasmini* yuboring 📸`
    );
  });
});

// ======== PHOTO (CHEK) =========
bot.on("photo", async (ctx) => {
  const session = getSession(ctx.from.id);
  if (!session || session.step !== "waiting_receipt") return;

  const fileId = ctx.message.photo.at(-1).file_id;
  const userTgId = String(ctx.from.id);

  pendingPayments[userTgId] = {
    plan: session.plan,
    fileId,
    userMessageId: ctx.message.message_id,
  };

  await bot.telegram.sendPhoto(SUPER_ADMIN_ID, fileId, {
    caption:
      `🧾 *Yangi to'lov cheki!*\n\n` +
      `👤 Admin: ${ctx.from.first_name} ${ctx.from.last_name || ""}\n` +
      `🆔 TG ID: \`${userTgId}\`\n` +
      `📦 Plan: *${session.plan.name}* — ${session.plan.price}$\n` +
      `⏳ Muddat: ${session.plan.duration}\n\n` +
      `Tasdiqlaysizmi?`,
    parse_mode: "Markdown",
    reply_markup: {
      inline_keyboard: [
        [{ text: "✅ Tasdiqlash", callback_data: `approve_${userTgId}` }],
        [{ text: "❌ Rad etish", callback_data: `reject_${userTgId}` }],
      ],
    },
  });

  ctx.reply("✅ Chek muvaffaqiyatli yuborildi! Admin tez orada tasdiqlaydi ⏳");
  clearSession(ctx.from.id);
});

// ======== APPROVE =========
bot.action(/approve_(.*)/, async (ctx) => {
  const userTgId = ctx.match[1];
  const payment = pendingPayments[userTgId];

  if (!payment) return ctx.answerCbQuery("❌ Bu to'lov allaqachon ko'rib chiqilgan!", true);

  const admin = await prisma.admin.findUnique({ where: { tgId: userTgId } });
  if (!admin) return ctx.answerCbQuery("User topilmadi!", true);

  const plan = payment.plan;

  const monthsMap = {
    MONTHLY: 1,
    THREE_MONTHS: 3,
    SIX_MONTHS: 6,
    YEARLY: 12,
  };

  const months = monthsMap[plan.type] || 1;
  const expiresAt = new Date();
  expiresAt.setMonth(expiresAt.getMonth() + months);

  await prisma.subscription.upsert({
    where: { adminId: admin.id },
    update: { limit: plan.limit, subjectLimit: plan.branch, type: plan.type, expiresAt },
    create: {
      adminId: admin.id,
      limit: plan.limit,
      subjectLimit: plan.branch,
      type: plan.type,
      expiresAt,
    },
  });

  delete pendingPayments[userTgId];

  await ctx.editMessageCaption({
    caption: ctx.callbackQuery.message.caption + "\n\n✅ *TASDIQLANDI*",
    parse_mode: "Markdown",
  });

  await ctx.answerCbQuery("Tasdiqlandi!");

  bot.telegram.sendMessage(
    userTgId,
    `🎉 *Tabriklaymiz!* To'lovingiz tasdiqlandi!\n\n` +
    `📦 Plan: *${plan.name}*\n` +
    `⏳ Muddat: ${months} oy\n` +
    `📅 Tugash sanasi: ${expiresAt.toLocaleDateString("uz-UZ")}\n\n` +
    `Endi botdan cheksiz foydalanavering! 🔥`,
    { parse_mode: "Markdown" }
  );
});

// ======== REJECT =========
bot.action(/reject_(.*)/, async (ctx) => {
  const userTgId = ctx.match[1];
  delete pendingPayments[userTgId];

  await ctx.editMessageCaption({
    caption: ctx.callbackQuery.message.caption + "\n\n❌ *RAD ETILDI*",
    parse_mode: "Markdown",
  });

  await ctx.answerCbQuery("Rad etildi");
  bot.telegram.sendMessage(userTgId, "❌ To'lov rad etildi. Chekni qayta tekshiring yoki admin bilan bog'laning.");
});

// ======== LAUNCH =========
bot.launch();
console.log("🚀 Bot muvaffaqiyatli ishga tushdi! @rovixwb king mode ON 🔥");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));