import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { aiService } from '../services';
import { Send, X, Bot, User as UserIcon } from 'lucide-react';
import { OPEN_LIBRARY_ASSISTANT_EVENT } from '../utils/assistantEvents';
import { ASSISTANT_NAME } from '../config/branding';

const SUGGESTIONS = {
  LIBRARIAN: [
    'What books are available?',
    'How do I manage bulk book imports?',
    'What should I check for overdue borrowing records?',
  ],
  TEACHER: [
    'Find an e-book for my level',
    'Check my borrowing records',
    'How do I search for books?',
  ],
  STUDENT: [
    'Find an e-book for my level',
    'Check my loans',
    'How do I borrow a book?',
  ],
  GUEST: [
    'How do I search for books?',
    'How do I borrow a book?',
    'How do I open an e-book?',
  ],
};

const AIAssistant = ({ showLauncher = true }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState(() => {
    try {
      const saved = localStorage.getItem('ai_assistant_language');
      if (saved === 'Kinyarwanda' || saved === 'English') return saved;
    } catch (e) {
      // ignore
    }
    return 'English';
  });
  const [messages, setMessages] = useState(() => {
    const savedLang = (() => {
      try {
        const saved = localStorage.getItem('ai_assistant_language');
        if (saved === 'Kinyarwanda') return 'Kinyarwanda';
        if (saved === 'English') return 'English';
      } catch (e) {
        // ignore
      }
      return 'English';
    })();
    if (savedLang === 'Kinyarwanda') {
      return [
        {
          role: 'assistant',
          text: "Muraho! Ndi umufasha wawe wa Hope Haven Library. Nakugira inama kandi nkagufasha kubona ibitabo, kumenya aho biherereye, gusoma e-books, gutira no gusubiza ibitabo, ndetse no gukoresha serivisi z'isomero. Ni iki wifuza kumenya uyu munsi?",
        },
      ];
    }
    return [
      {
        role: 'assistant',
        text: 'Hello! I am the Hope Haven Library Assistant. I can help you find books, check their locations and availability, read e-books, borrow and return books, and use library services. What would you like to know today?',
      },
    ];
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesRef = useRef(null);

  useEffect(() => {
    const openAssistant = () => setOpen(true);
    window.addEventListener(OPEN_LIBRARY_ASSISTANT_EVENT, openAssistant);
    return () => window.removeEventListener(OPEN_LIBRARY_ASSISTANT_EVENT, openAssistant);
  }, []);

  useEffect(() => {
    if (open && messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }
  }, [messages, open]);

  const sendMessage = async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text || loading) return;

    const selectedLanguage = language === 'Kinyarwanda' ? 'Kinyarwanda' : 'English';
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setLoading(true);

    try {
      const conversation = messages
        .slice(-6)
        .map(({ role, text: content }) => ({ role, content }));
      const response = await aiService.chat({ message: text, language: selectedLanguage, conversation });
      const payload = response?.data?.data || response?.data || {};
      const answer = String(payload.answer || 'The assistant could not provide an answer. Please try again.');
      const actions = Array.isArray(payload.actions) ? payload.actions : [];

      setMessages((prev) => [...prev, { role: 'assistant', text: answer, actions }]);

      if (actions.length) {
        // Navigation actions are rendered inline; no mutation is performed by chat.
      }
    } catch (error) {
      const status = error.response?.status;
      const code = error.response?.data?.code;
      const fallbackMessage = status === 401
        ? 'Your session has expired. Sign in again to continue using the assistant.'
        : status === 403
          ? 'Your account is not permitted to use this assistant feature. Contact the librarian if you need help.'
          : String(error.response?.data?.message || (
            code === 'CONTEXT_UNAVAILABLE'
              ? 'Live library information is temporarily unavailable. I can still answer documented workflow questions.'
              : 'The assistant could not complete that request. Please try again or contact the librarian.'
          ));
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: fallbackMessage },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const suggestions = SUGGESTIONS[user?.role] || SUGGESTIONS.GUEST;

  const panel = (
    <div className="fixed bottom-20 right-4 z-50 flex h-[70vh] max-h-[70vh] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:bottom-6 sm:right-6 sm:h-[70vh] sm:max-h-[70vh] sm:w-96">
      <div className="flex items-center justify-between bg-[#3f6115] px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5" />
          <div>
            <p className="text-sm font-bold">{ASSISTANT_NAME}</p>
            <p className="text-2xs text-[#e8f5d8]">Books • E-books • Borrowing • Returns</p>
          </div>
        </div>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 hover:bg-white/15" aria-label="Close assistant">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={messagesRef} className="flex-1 space-y-3 overflow-y-auto bg-[#f8faf6] p-4 dark:bg-slate-950">
        {messages.map((message, index) => (
          <div key={index} className={`flex gap-2 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            {message.role === 'assistant' && <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#8DC640] text-white"><Bot className="h-4 w-4" /></div>}
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${message.role === 'user' ? 'bg-[#8DC640] text-white' : 'border border-gray-200 bg-white text-gray-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'}`}>
              <p className="whitespace-pre-wrap">{message.text}</p>
              {message.actions?.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {message.actions.map((action, actionIndex) => (
                    <button
                      key={`${action.path}-${actionIndex}`}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        navigate(action.path);
                      }}
                      className="block w-full rounded-lg bg-[#f6fbe7] px-2.5 py-1.5 text-left text-xs font-semibold text-[#3f6115] border border-[#d9ecc9]"
                    >
                      {action.label || action.path}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {message.role === 'user' && <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3f6115] text-white"><UserIcon className="h-4 w-4" /></div>}
          </div>
        ))}
        {loading && (
          <div className="flex justify-start gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#8DC640] text-white"><Bot className="h-4 w-4" /></div>
            <div className="rounded-2xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">Assistant is typing…</div>
          </div>
        )}
      </div>

      {messages.length <= 1 && (
        <div className="border-t border-gray-100 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-2xs font-semibold uppercase tracking-wide text-gray-500">Suggested help</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {suggestions.slice(0, 3).map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => sendMessage(suggestion)} className="rounded-full border border-[#8DC640] bg-[#f6fbe7] px-2.5 py-1 text-xs font-medium text-[#3f6115] hover:bg-[#e7f5d6]">
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-gray-100 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <select
          value={language}
          onChange={(event) => {
            const newLang = event.target.value;
            setLanguage(newLang);
            try {
              localStorage.setItem('ai_assistant_language', newLang);
            } catch (e) {
              // ignore
            }
            // Update greeting if it's the only message
            if (messages.length === 1 && messages[0].role === 'assistant') {
              if (newLang === 'Kinyarwanda') {
                setMessages([
                  {
                    role: 'assistant',
                    text: "Muraho! Ndi umufasha wawe wa Hope Haven Library. Nakugira inama kandi nkagufasha kubona ibitabo, kumenya aho biherereye, gusoma e-books, gutira no gusubiza ibitabo, ndetse no gukoresha serivisi z'isomero. Ni iki wifuza kumenya uyu munsi?",
                  },
                ]);
              } else {
                setMessages([
                  {
                    role: 'assistant',
                    text: 'Hello! I am the Hope Haven Library Assistant. I can help you find books, check their locations and availability, read e-books, borrow and return books, and use library services. What would you like to know today?',
                  },
                ]);
              }
            }
          }}
          className="rounded-lg border border-gray-300 bg-white px-2 py-2 text-xs text-gray-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          aria-label="Assistant language"
        >
          <option value="English">English</option>
          <option value="Kinyarwanda">Ikinyarwanda</option>
        </select>
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') sendMessage(input);
          }}
          placeholder="Ask about books, E-books, loans…"
          className="h-10 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 placeholder:text-gray-500 focus:border-[#8DC640] focus:outline-none focus:ring-2 focus:ring-[#8DC640] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400"
        />
        <button type="button" onClick={() => sendMessage(input)} disabled={loading || !input.trim()} className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#8DC640] text-white hover:bg-[#7ab332] disabled:bg-gray-300" aria-label="Send message">
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed bottom-4 right-4 z-50 sm:bottom-6 sm:right-6">
      {!open && showLauncher ? (
        <button type="button" onClick={() => setOpen(true)} className="flex h-14 w-14 items-center justify-center rounded-full bg-[#3f6115] text-white shadow-lg transition hover:bg-[#2f4a0e] focus:outline-none focus:ring-2 focus:ring-[#8DC640]" aria-label={`Open ${ASSISTANT_NAME}`}>
          <Bot className="h-7 w-7" />
        </button>
      ) : open ? (
        <div className="relative">
          {panel}
          <button type="button" onClick={() => setOpen(false)} className="absolute -top-3 -right-3 flex h-8 w-8 items-center justify-center rounded-full bg-gray-800 text-white shadow-md hover:bg-gray-700" aria-label="Close assistant panel">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
};

export default AIAssistant;
