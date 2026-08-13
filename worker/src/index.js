// TeleWatch Worker - 完整版
// 功能：发送消息 + 获取联系人列表 + 获取消息列表 + 健康检查

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Auth-Key',
  'Access-Control-Max-Age': '86400',
};

const JSON_HEADERS = {
  ...CORS_HEADERS,
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Pragma': 'no-cache',
};

export default {
  async fetch(request, env) {
    // ==========================================
    // 1. CORS 预检
    // ==========================================
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // ==========================================
    // 2. 健康检查（不需要鉴权）
    // ==========================================
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'telewatch-proxy' }), {
        status: 200,
        headers: JSON_HEADERS,
      });
    }

// ==========================================
// 3. 获取联系人列表 GET /getContacts（需要鉴权）
// ==========================================
if (url.pathname === '/getContacts') {
  const authKey = request.headers.get('X-Auth-Key');
  if (!env.AUTH_KEY || authKey !== env.AUTH_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: JSON_HEADERS,
    });
  }

  if (!env.BOT_TOKEN) {
    return new Response(JSON.stringify({ ok: false, error: 'BOT_TOKEN not configured' }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }

  try {
    // ✅ 修改这里：加上 offset=-1 获取所有历史消息
    const tgResponse = await fetch(
      `https://api.telegram.org/bot${env.BOT_TOKEN}/getUpdates?limit=100&offset=-1`,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }
    );

    const rawData = await tgResponse.text();
    const tgResult = JSON.parse(rawData);

    if (tgResult.ok && tgResult.result) {
      const contactMap = new Map();
      tgResult.result.forEach(update => {
        const msg = update.message;
        if (!msg || !msg.from) return;

        const id = msg.from.id;
        if (!contactMap.has(id)) {
          let name = msg.from.first_name || '';
          if (msg.from.last_name) name += ' ' + msg.from.last_name;
          if (!name && msg.from.username) name = '@' + msg.from.username;
          if (!name) name = '未知用户';

          contactMap.set(id, {
            name: name,
            lastMsg: msg.text || msg.caption || '[非文本]',
            lastTime: msg.date ? new Date(msg.date * 1000).toLocaleTimeString('zh-CN', {
              hour: '2-digit',
              minute: '2-digit'
            }) : '--:--'
          });
        }
      });

      const contacts = Array.from(contactMap.values());
      contacts.sort((a, b) => b.lastTime.localeCompare(a.lastTime));

      return new Response(JSON.stringify({
        ok: true,
        contacts: contacts
      }), {
        status: 200,
        headers: JSON_HEADERS,
      });
    }

    return new Response(rawData, {
      status: tgResponse.status,
      headers: JSON_HEADERS,
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }
}

    // ==========================================
    // 4. 获取消息列表 GET/POST /getUpdates（需要鉴权）
    // ==========================================
    if (url.pathname === '/getUpdates') {
      // 4.1 鉴权
      const authKey = request.headers.get('X-Auth-Key');
      if (!env.AUTH_KEY || authKey !== env.AUTH_KEY) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
          status: 401,
          headers: JSON_HEADERS,
        });
      }

      if (!env.BOT_TOKEN) {
        return new Response(JSON.stringify({ ok: false, error: 'BOT_TOKEN not configured' }), {
          status: 500,
          headers: JSON_HEADERS,
        });
      }

      // 4.2 获取参数：支持 GET 查询参数 或 POST JSON body
      let offset = 0;
      let timeout = 5;

      if (request.method === 'GET') {
        offset = url.searchParams.get('offset') || 0;
        timeout = url.searchParams.get('timeout') || 5;
      } else if (request.method === 'POST') {
        try {
          const body = await request.json();
          offset = body.offset || 0;
          timeout = body.timeout || 5;
        } catch (e) {
          // body 解析失败，使用默认值
        }
      } else {
        return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
          status: 405,
          headers: JSON_HEADERS,
        });
      }

      try {
        // 4.3 请求 Telegram API
        const tgResponse = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/getUpdates?offset=${offset}&timeout=${timeout}`,
          {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
          }
        );

        const rawData = await tgResponse.text();
        const tgResult = JSON.parse(rawData);

        // 4.4 服务端格式化数据
        if (tgResult.ok && tgResult.result) {
          const formattedMessages = tgResult.result
            .map(update => {
              const msg = update.message;
              if (!msg) return null;

              // 格式化发送者名称
              let sender = '';
              if (msg.from) {
                sender = msg.from.first_name || '';
                if (msg.from.last_name) sender += ' ' + msg.from.last_name;
                if (!sender && msg.from.username) sender = '@' + msg.from.username;
              }
              if (!sender) sender = '未知用户';

              // 格式化时间
              const date = msg.date ? new Date(msg.date * 1000) : new Date();
              const timeStr = date.toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
              });

              // 提取消息内容
              let text = '';
              if (msg.text) {
                text = msg.text;
              } else if (msg.caption) {
                text = msg.caption;
              } else {
                text = '[非文本消息]';
              }

              return {
                id: update.update_id,
                sender: sender,
                text: text,
                time: timeStr,
                chatId: msg.chat ? msg.chat.id : null,
                isMe: msg.from ? msg.from.id.toString() === (env.MY_CHAT_ID || '') : false,
              };
            })
            .filter(item => item !== null);

          return new Response(JSON.stringify({
            ok: true,
            messages: formattedMessages,
          }), {
            status: 200,
            headers: JSON_HEADERS,
          });
        }

        return new Response(rawData, {
          status: tgResponse.status,
          headers: JSON_HEADERS,
        });
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err.message }), {
          status: 500,
          headers: JSON_HEADERS,
        });
      }
    }

    // ==========================================
    // 5. 发送消息 POST /（需要鉴权）
    // ==========================================

    // 5.1 鉴权
    const authKey = request.headers.get('X-Auth-Key');
    if (!env.AUTH_KEY || authKey !== env.AUTH_KEY) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: JSON_HEADERS,
      });
    }

    if (!env.BOT_TOKEN) {
      return new Response(JSON.stringify({ ok: false, error: 'BOT_TOKEN not configured' }), {
        status: 500,
        headers: JSON_HEADERS,
      });
    }

    // 5.2 只允许 POST
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
        status: 405,
        headers: JSON_HEADERS,
      });
    }

    try {
      const body = await request.json();
      const { method, params } = body;

      if (!method) {
        return new Response(JSON.stringify({ ok: false, error: 'Missing method' }), {
          status: 400,
          headers: JSON_HEADERS,
        });
      }

      // 5.3 转发到 Telegram Bot API
      const tgResponse = await fetch(
        `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params || {}),
        }
      );

      const data = await tgResponse.text();

      return new Response(data, {
        status: tgResponse.status,
        headers: JSON_HEADERS,
      });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), {
        status: 500,
        headers: JSON_HEADERS,
      });
    }
  },
};
