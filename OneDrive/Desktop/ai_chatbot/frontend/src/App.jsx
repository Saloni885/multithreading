import React, { useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const quickReplies = ["I feel sad", "I feel anxious", "I need help", "I feel happy"];
const API_BASE = "http://127.0.0.1:5000";

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authView, setAuthView] = useState("login");
  const [view, setView] = useState("chat");
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signupName, setSignupName] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("user")) || null;
    } catch {
      return null;
    }
  });
  const [messages, setMessages] = useState([{ role: "assistant", text: "Hi, I’m here with you." }]);
  const [conversationId, setConversationId] = useState(null);
  const [input, setInput] = useState("");
  const [mood, setMood] = useState("Calm");
  const [voiceOn, setVoiceOn] = useState(true);
  const [listening, setListening] = useState(false);
  const [selectedLang, setSelectedLang] = useState("en-US");
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState("");

  const recognitionRef = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (!user) return;
    setIsLoggedIn(true);

    const fetchHistory = async () => {
      try {
        const res = await fetch(`${API_BASE}/chat-history?user_id=${user.user_id}`);
        const data = await res.json();
        const history = data.chat_history || [];
        setConversationId(data.conversation_id || null);

        const defaultGreeting = { role: "assistant", text: "Hi, I’m here with you." };
        setMessages(history.length > 0
          ? [defaultGreeting, ...history.map((m) => ({ role: m.sender, text: m.content }))]
          : [defaultGreeting]
        );
      } catch {
        setMessages([{ role: "assistant", text: "Hi, I’m here with you." }]);
      }
    };

    fetchHistory();
  }, [user]);

  useEffect(() => {
    localStorage.setItem("user", JSON.stringify(user));
  }, [user]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, view]);

  const moodCounts = useMemo(() => {
    const counts = { Sad: 0, Calm: 0, Anxious: 0, Happy: 0 };
    messages.forEach((m) => {
      const t = m.text.toLowerCase();
      if (t.includes("sad") || t.includes("alone") || t.includes("hurt")) counts.Sad++;
      else if (t.includes("anxious") || t.includes("worried") || t.includes("panic")) counts.Anxious++;
      else if (t.includes("happy") || t.includes("good") || t.includes("better")) counts.Happy++;
      else counts.Calm++;
    });
    return counts;
  }, [messages]);

  const speak = (text) => {
    if (!voiceOn || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = selectedLang;
    utter.rate = 1;
    utter.pitch = 1.05;
    window.speechSynthesis.speak(utter);
  };

  const askOllama = async (text, type) => {
    const promptMap = {
      sad: `You are a warm mental-health support chatbot. Reply in 4 to 6 sentences with empathy, encouragement, and one gentle follow-up question. The user feels sad. User said: ${text}`,
      anxious: `You are a calm mental-health support chatbot. Reply in 4 to 6 sentences with reassurance, grounding, and one simple breathing suggestion. The user feels anxious. User said: ${text}`,
      general: `You are a supportive friendly chatbot. Reply in 3 to 5 sentences naturally and warmly, with one helpful follow-up question. User said: ${text}`,
    };

    const res = await fetch("http://localhost:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama3",
        prompt: promptMap[type] || promptMap.general,
        stream: false,
        options: { temperature: 0.8, top_p: 0.9, num_predict: 180 },
      }),
    });

    const data = await res.json();
    return data.response || "I’m here with you.";
  };

  const generateReply = async (userText) => {
    const t = userText.toLowerCase();
    const crisisWords = ["suicide", "kill myself", "end it", "self harm", "hurt myself", "want to die", "die"];

    if (crisisWords.some((w) => t.includes(w))) {
      setMood("Sad");
      return "I’m really sorry you’re going through this. If you may be in immediate danger in India, call 112 now. For mental health support, contact Tele-MANAS at 14416 or 1800-891-4416.";
    }

    if (t.includes("sad") || t.includes("down") || t.includes("alone")) {
      setMood("Sad");
      return await askOllama(userText, "sad");
    }
    if (t.includes("anxious") || t.includes("worried") || t.includes("panic")) {
      setMood("Anxious");
      return await askOllama(userText, "anxious");
    }
    if (t.includes("happy") || t.includes("good") || t.includes("better")) {
      setMood("Happy");
      return await askOllama(userText, "general");
    }

    setMood("Calm");
    return await askOllama(userText, "general");
  };

  const sendMessage = async (text) => {
    const value = text.trim();
    if (!value || loading || !user) return;

    setMessages((prev) => [...prev, { role: "user", text: value }]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: user.user_id, conversation_id: conversationId, message: value }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Chat failed");

      setConversationId(data.conversation_id);
      setMessages((prev) => [...prev, { role: "assistant", text: data.reply || "I’m here with you." }]);
      speak(data.reply || "I’m here with you.");
    } catch {
      const fallback = "I’m here with you. Please try again.";
      setMessages((prev) => [...prev, { role: "assistant", text: fallback }]);
      speak(fallback);
    } finally {
      setLoading(false);
    }
  };

  const startVoice = () => {
    if (!SpeechRecognition) return alert("Speech recognition is not supported in this browser.");
    if (recognitionRef.current) recognitionRef.current.stop();

    const recognition = new SpeechRecognition();
    recognition.lang = selectedLang;
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setInput(transcript);
      sendMessage(transcript);
    };

    recognitionRef.current = recognition;
    recognition.start();
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError("");

    try {
      const res = await fetch(`${API_BASE}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: loginUsername, password: loginPassword }),
      });
      const data = await res.json();

      if (!res.ok) {
        setAuthError(data.error || "Invalid username or password");
        return;
      }

      setUser({ user_id: data.user_id, username: data.username });
      setIsLoggedIn(true);
      setView("chat");
    } catch {
      setAuthError("Login failed");
    }
  };

  const handleSignup = async (e) => {
    e.preventDefault();
    setAuthError("");

    try {
      const res = await fetch(`${API_BASE}/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: signupUsername,
          email: signupEmail,
          password: signupPassword,
          name: signupName,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setAuthError(data.error || "Signup failed");
        return;
      }

      setAuthView("login");
      setLoginUsername(signupUsername);
      setLoginPassword("");
      setAuthError("Signup successful. Please login.");
    } catch {
      setAuthError("Signup failed");
    }
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setUser(null);
    setConversationId(null);
    setMessages([{ role: "assistant", text: "Hi, I’m here with you." }]);
    setLoginUsername("");
    setLoginPassword("");
    localStorage.removeItem("user");
  };

  if (!isLoggedIn) {
    return (
      <div className="app auth-bg">
        <div className="auth-card card">
          <div className="brand auth-brand">
            <div className="logo pulse-logo">M</div>
            <div>
              <h1>Mind Oasis</h1>
              <p>Soft, supportive, and private</p>
            </div>
          </div>

          <div className="safe-badge">Safe space for healing</div>

          <div className="tabs">
            <button type="button" className={authView === "login" ? "active" : ""} onClick={() => setAuthView("login")}>Login</button>
            <button type="button" className={authView === "signup" ? "active" : ""} onClick={() => setAuthView("signup")}>Sign Up</button>
          </div>

          {authError && <p style={{ marginTop: "10px", color: "#b45309" }}>{authError}</p>}

          {authView === "login" ? (
            <form className="auth-form" onSubmit={handleLogin}>
              <input value={loginUsername} onChange={(e) => setLoginUsername(e.target.value)} placeholder="Username" />
              <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} placeholder="Password" />
              <button className="primary" type="submit">Login</button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleSignup}>
              <input value={signupName} onChange={(e) => setSignupName(e.target.value)} placeholder="Full Name" />
              <input value={signupUsername} onChange={(e) => setSignupUsername(e.target.value)} placeholder="Username" />
              <input value={signupEmail} onChange={(e) => setSignupEmail(e.target.value)} placeholder="Email" />
              <input type="password" value={signupPassword} onChange={(e) => setSignupPassword(e.target.value)} placeholder="Password" />
              <button className="primary" type="submit">Create Account</button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="shell">
        <aside className="card sidebar">
          <div className="brand">
            <div className="logo pulse-logo">M</div>
            <div>
              <h1>Mind Oasis</h1>
              <p>Soft, supportive, and private</p>
            </div>
          </div>

          <div className="safe-badge">You are in a calm zone</div>

          <div className="tabs">
            <button type="button" className={view === "chat" ? "active" : ""} onClick={() => setView("chat")}>Chat</button>
            <button type="button" className={view === "dashboard" ? "active" : ""} onClick={() => setView("dashboard")}>Dashboard</button>
            <button type="button" onClick={handleLogout}>Logout</button>
          </div>

          <div className="userbox">
            <div className={`mood-pill mood-${mood.toLowerCase()}`}>{mood} mode</div>
            <label>
              Language
              <select value={selectedLang} onChange={(e) => setSelectedLang(e.target.value)}>
                <option value="en-US">English</option>
                <option value="hi-IN">Hindi</option>
              </select>
            </label>
            <label className="toggle">
              <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} /> Voice output
            </label>
            <div className="mini-stats">
              {["Sad", "Calm", "Anxious", "Happy"].map((m) => (
                <div key={m} className="stat">
                  <span>{m}</span>
                  <b>{moodCounts[m]}</b>
                </div>
              ))}
            </div>
          </div>
        </aside>

        <main className="card chat">
          {view === "chat" ? (
            <>
              <div className="chathead">
                <div>
                  <h2>Talk to Mind Oasis</h2>
                  <p>Voice input, voice reply, and mood tracking</p>
                </div>
                <div className="meta">{listening ? "Listening..." : loading ? "Thinking..." : `Mood: ${mood}`}</div>
              </div>

              <div className="quick-replies">
                {quickReplies.map((q) => (
                  <button key={q} type="button" className="quick-btn" onClick={() => sendMessage(q)}>
                    {q}
                  </button>
                ))}
              </div>

              <div className="messages">
                {messages.map((m, i) => (
                  <div key={i} className={`bubble ${m.role}`}>
                    <span>{m.role}</span>
                    <p>{m.text}</p>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              <div className="composer">
                <button type="button" className="voice-btn" onClick={startVoice}>
                  {listening ? "🎙️ Listening" : "🎤 Speak"}
                </button>
                <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendMessage(input)} placeholder="Type your message..." />
                <button type="button" className="primary" onClick={() => sendMessage(input)}>Send</button>
              </div>
            </>
          ) : (
            <>
              <div className="chathead">
                <div>
                  <h2>Mood Dashboard</h2>
                  <p>Your recent emotional activity summary</p>
                </div>
                <div className="meta">Total messages: {messages.length}</div>
              </div>

              <div className="dashboard-area">
                <div className="chart-card">
                  <div className="chart-head">
                    <div>
                      <h3>Mood summary</h3>
                      <p>Counts from your recent messages</p>
                    </div>
                  </div>
                  <div className="bar-chart">
                    {[
                      { label: "Sad", value: moodCounts.Sad, color: "#a7c7e7" },
                      { label: "Calm", value: moodCounts.Calm, color: "#a8dadc" },
                      { label: "Anxious", value: moodCounts.Anxious, color: "#d8c7f0" },
                      { label: "Happy", value: moodCounts.Happy, color: "#b7d3b0" },
                    ].map((item) => (
                      <div key={item.label} className="bar-row">
                        <div className="bar-label">{item.label}</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${(item.value / Math.max(1, moodCounts.Sad, moodCounts.Calm, moodCounts.Anxious, moodCounts.Happy)) * 100}%`,
                              background: item.color,
                            }}
                          />
                        </div>
                        <div className="bar-value">{item.value}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="dashboard-note">
                  Current mood is <b>{mood}</b>. Voice output is {voiceOn ? "ON" : "OFF"}.
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}