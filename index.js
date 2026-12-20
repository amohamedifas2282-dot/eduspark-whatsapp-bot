require('dotenv').config();
const express = require('express');
const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const ADMIN_PHONE = '94781023055';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const SUBJECTS = [
  '1. Marine Engineering Fundamentals',
  '2. Applied Mathematics',
  '3. Applied Mechanics',
  '4. Thermodynamics',
  '5. Fluid Mechanics',
  '6. Electrical & Electronics',
  '7. Workshop Technology',
  '8. English & Communication'
];

async function sendText(to, body) {
  await axios.post(
    `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body }
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    }
  );
}

async function sendMenuButtons(to) {
  await axios.post(
    `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: 'Eduspark Academy-க்கு வரவேற்கிறோம்!\nஎன்ன தேவை என்பதைத் தேர்ந்தெடுக்கவும்:'
        },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'MENU_BOOKS', title: 'Book Orders' } },
            { type: 'reply', reply: { id: 'MENU_CLASS', title: 'Class Inquiry' } }
          ]
        }
      }
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    }
  );
}

async function sendSubjectPrompt(to, step) {
  const listText = SUBJECTS.join('\n');
  const note =
    step === 0
      ? 'குறைந்தது 1 பாடத்தைத் தேர்ந்தெடுக்கவும் (எண் 1-8 அனுப்பவும்):'
      : 'மேலும் பாடம் சேர்க்க எண் 1-8 அனுப்பவும், அல்லது SKIP என அனுப்பவும்:';

  await axios.post(
    `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          text: `Ocean University பாடங்கள்:\n${listText}\n\n${note}`
        },
        action: {
          buttons:
            step === 0
              ? [{ type: 'reply', reply: { id: 'SUB_1', title: '1. Marine Eng' } }]
              : [
                  { type: 'reply', reply: { id: 'SKIP_SUBJECT', title: 'Skip' } },
                  { type: 'reply', reply: { id: 'SUB_2', title: '2. Applied Math' } }
                ]
        }
      }
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    }
  );
}

async function getSession(phone) {
  const { data } = await supabase
    .from('bot_sessions')
    .select('*')
    .eq('phone', phone)
    .single();
  return data || { phone, stage: 'IDLE', subjects: [] };
}

async function saveSession(phone, stage, subjects = []) {
  await supabase.from('bot_sessions').upsert({
    phone,
    stage,
    subjects,
    updated_at: new Date().toISOString()
  });
}

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
  res.sendStatus(200);

  try {
    const msg =
      req.body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!msg) return;

    const from = msg.from;
    const text = (msg.text?.body || '').trim();
    const buttonId = msg.interactive?.button_reply?.id || '';

    // Admin commands
    if (from === ADMIN_PHONE && /^\/(confirm|reject)\s+/i.test(text)) {
      const [, action, orderId] = text.match(/^\/(confirm|reject)\s+(\S+)/i);
      const status = action.toLowerCase() === 'confirm' ? 'CONFIRMED' : 'REJECTED';

      const { data: order } = await supabase
        .from('book_orders')
        .update({ status })
        .eq('order_id', orderId)
        .select()
        .single();

      if (order) {
        await sendText(
          order.customer_phone,
          `Order ${order.order_id} நிலை: ${status}.`
        );
        await sendText(ADMIN_PHONE, `${order.order_id} -> ${status} எனப் புதுப்பிக்கப்பட்டது.`);
      } else {
        await sendText(ADMIN_PHONE, `Order ${orderId} கிடைக்கவில்லை.`);
      }
      return;
    }

    const session = await getSession(from);
    const lower = text.toLowerCase();

    if (lower === 'hi' || lower === 'hello' || lower === 'menu') {
      await saveSession(from, 'MAIN_MENU', []);
      await sendMenuButtons(from);
      return;
    }

    if (buttonId === 'MENU_CLASS' || lower === 'class') {
      await saveSession(from, 'IDLE', []);
      await sendText(
        from,
        'Eduspark Academy வகுப்புகள்:\n- G.C.E. A/L Combined Maths (2027 / Repeaters / 2028)\n- Beginner English\n- Ocean University Marine Engineering Aptitude\n\nBook order தொடங்க "hi" என அனுப்பவும்.'
      );
      return;
    }

    if (buttonId === 'MENU_BOOKS' || session.stage === 'MAIN_MENU') {
      await saveSession(from, 'SELECT_SUBJECTS', []);
      await sendSubjectPrompt(from, 0);
      return;
    }

    if (session.stage === 'SELECT_SUBJECTS') {
      let subjects = Array.isArray(session.subjects) ? [...session.subjects] : [];

      if (buttonId === 'SKIP_SUBJECT' || lower === 'skip') {
        if (subjects.length === 0) {
          await sendSubjectPrompt(from, 0);
          return;
        }
        const orderId = `ESP-${Date.now().toString().slice(-6)}`;
        await supabase.from('book_orders').insert({
          order_id: orderId,
          customer_phone: from,
          subjects,
          status: 'PENDING'
        });

        await saveSession(from, 'IDLE', []);
        await sendText(
          from,
          `உங்கள் Order பதிவு செய்யப்பட்டது!\nOrder ID: ${orderId}\nபாடங்கள்: ${subjects.join(', ')}\nAdmin உறுதிப்படுத்தியதும் தகவல் வரும்.`
        );
        await sendText(
          ADMIN_PHONE,
          `புதிய Book Order!\nOrder ID: ${orderId}\nCustomer: ${from}\nபாடங்கள்: ${subjects.join(', ')}\n\n/confirm ${orderId}\n/reject ${orderId}`
        );
        return;
      }

      const numMatch = (buttonId.startsWith('SUB_') ? buttonId.replace('SUB_', '') : text).match(/^[1-8]$/);
      if (numMatch) {
        const picked = SUBJECTS[Number(numMatch[0]) - 1];
        if (!subjects.includes(picked)) subjects.push(picked);
        await saveSession(from, 'SELECT_SUBJECTS', subjects);
        await sendSubjectPrompt(from, subjects.length);
      } else {
        await sendSubjectPrompt(from, subjects.length);
      }
    }
  } catch (err) {
    console.error('Webhook error:', err.message);
  }
});

app.listen(PORT, () => {
  console.log(`Eduspark Bot running on port ${PORT}`);
});
