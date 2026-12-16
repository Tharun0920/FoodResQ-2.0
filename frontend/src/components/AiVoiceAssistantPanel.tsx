import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { ApiError, apiRequest } from '../lib/api';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
}

export function AiVoiceAssistantPanel() {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: `Hello ${user?.full_name || ''}. I am your FoodResQ 2.0 Explainable AI Assistant (${user?.role} scope). Ask about your authorized donations, requests, SHAP forecasts, Quantum Lab benchmarks, 4-digit handover verification, or enter "Explain transaction FRQ-2026-00001".`,
      provider: 'system',
    },
  ]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  // Voice assistant state (explicit activation only — never listens continuously without consent!)
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<any>(null);

  const currentSpeechLocale =
    SUPPORTED_LANGUAGES.find((l) => l.code === i18n.language)?.speechLocale || 'en-US';

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore cleanup
      }
    };
  }, []);

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = currentSpeechLocale;
      utter.onstart = () => setSpeaking(true);
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utter);
    } catch {
      setSpeaking(false);
    }
  };

  const stopSpeaking = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setSending(true);
    try {
      const res = await apiRequest<{ conversation_id: string; reply: string; provider_used: string }>(
        '/api/assistant/chat',
        {
          method: 'POST',
          body: {
            message: text,
            conversation_id: conversationId,
            language: i18n.language,
          },
        },
      );
      setConversationId(res.conversation_id);
      setMessages((prev) => [...prev, { role: 'assistant', content: res.reply, provider: res.provider_used }]);
      if (autoSpeak) {
        speakText(res.reply);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Assistant request failed.';
      setMessages((prev) => [...prev, { role: 'assistant', content: msg, provider: 'error' }]);
    } finally {
      setSending(false);
    }
  };

  const toggleMicrophone = async () => {
    setVoiceError('');
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }

    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setVoiceError('Browser Speech-to-Text (Web Speech API) is not supported in this browser. Type your question below.');
      return;
    }

    try {
      // Record explicit microphone consent
      await apiRequest('/api/profiles/consents', {
        method: 'POST',
        body: { consent_type: 'microphone_voice', granted: true },
      }).catch(() => {});

      const rec = new SpeechRecognitionCtor();
      rec.lang = currentSpeechLocale;
      rec.interimResults = false;
      rec.continuous = false; // Strictly single-utterance, never continuous background listening
      rec.onstart = () => setListening(true);
      rec.onend = () => setListening(false);
      rec.onerror = (ev: any) => {
        setListening(false);
        setVoiceError(`Microphone error: ${ev.error || 'permission denied'}`);
      };
      rec.onresult = (ev: any) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setInput(transcript);
          sendMessage(transcript);
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch {
      setListening(false);
      setVoiceError('Unable to activate microphone. Check browser permissions.');
    }
  };

  const quickPrompts = [
    'Summarize my authorized status and recent transactions',
    'Explain transaction FRQ-2026-00001',
    'How does Quantum Lab QAOA compare to classical optimization?',
    'How does the 4-digit handover verification code work?',
    'How does SHAP explain surplus and demand forecasts?',
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Role-Aware AI &amp; Voice Assistant</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Configured for NVIDIA NIM with deterministic rule-based fallback. Strictly respects backend RBAC and explains real transactions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoSpeak((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50"
          >
            {autoSpeak ? <Volume2 className="w-3.5 h-3.5 text-emerald-700" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
            Spoken Answers: {autoSpeak ? 'On' : 'Off'}
          </button>
          {speaking && (
            <button
              type="button"
              onClick={stopSpeaking}
              className="px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 bg-red-50 rounded-lg"
            >
              Stop Speaking
            </button>
          )}
        </div>
      </div>

      {voiceError && <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">{voiceError}</div>}

      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => sendMessage(q)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/40 rounded-lg transition-colors"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-[460px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line ${
                  m.role === 'user'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-800'
                }`}
              >
                <div>{m.content}</div>
                {m.role === 'assistant' && m.provider && m.provider !== 'system' && (
                  <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Engine: {m.provider}</span>
                    <button
                      type="button"
                      onClick={() => speakText(m.content)}
                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                    >
                      <Volume2 className="w-3 h-3" /> Read Aloud
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="p-3 border-t border-slate-200 flex items-center gap-2"
        >
          <button
            type="button"
            onClick={toggleMicrophone}
            aria-label={listening ? 'Stop microphone' : 'Start voice input'}
            className={`p-2.5 rounded-lg border transition-colors ${
              listening
                ? 'bg-red-600 text-white border-red-600'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? `Listening (${currentSpeechLocale})...` : 'Ask about donations, forecasts, Quantum Lab, or "Explain transaction FRQ-..."'}
            className="flex-1 px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
          <button
            type="submit"
            disabled={sending}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
          >
            <Send className="w-3.5 h-3.5" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
