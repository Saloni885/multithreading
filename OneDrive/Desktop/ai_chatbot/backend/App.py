from flask import Flask, request, jsonify
from flask_cors import CORS
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv
import os
import requests

load_dotenv()

app = Flask(__name__)
CORS(app)

app.config["SQLALCHEMY_DATABASE_URI"] = os.getenv("DATABASE_URL")
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
db = SQLAlchemy(app)

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "phi3:mini")


class User(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(100), unique=True, nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False)
    password = db.Column(db.String(255), nullable=False)

class Conversation(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False)
    title = db.Column(db.String(255), nullable=True)
    created_at = db.Column(db.DateTime, server_default=db.func.now())

class Message(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    conversation_id = db.Column(db.Integer, db.ForeignKey("conversation.id"), nullable=False)
    sender = db.Column(db.String(20), nullable=False)
    content = db.Column(db.Text, nullable=False)
    emotion = db.Column(db.String(20), nullable=True)
    is_crisis = db.Column(db.Boolean, default=False)
    created_at = db.Column(db.DateTime, server_default=db.func.now())

with app.app_context():
    db.create_all()

SAD_WORDS = ["sad", "cry", "lonely", "depressed", "unhappy", "hurt", "tired", "broken", "miserable"]
HAPPY_WORDS = ["happy", "great", "good", "awesome", "excited", "fine", "wonderful", "love", "joy"]
ANXIOUS_WORDS = ["anxious", "worried", "stress", "stressed", "nervous", "panic", "scared", "afraid", "fear"]
CRISIS_WORDS = [
    "suicide", "kill myself", "end my life", "want to die", "hurt myself",
    "self harm", "self-harm", "cut myself", "i can't go on", "cant go on"
]

def detect_emotion(text):
    t = text.lower()
    if any(w in t for w in CRISIS_WORDS):
        return "crisis"
    sad = sum(1 for w in SAD_WORDS if w in t)
    happy = sum(1 for w in HAPPY_WORDS if w in t)
    anxious = sum(1 for w in ANXIOUS_WORDS if w in t)
    if sad >= happy and sad >= anxious and sad > 0:
        return "sad"
    if happy >= sad and happy >= anxious and happy > 0:
        return "happy"
    if anxious >= sad and anxious >= happy and anxious > 0:
        return "anxious"
    return "neutral"

def detect_crisis(text):
    t = text.lower()
    return any(w in t for w in CRISIS_WORDS)

def crisis_response():
    return (
        "I’m really sorry you’re going through this. Your safety matters most right now. "
        "Please contact a trusted person nearby, local emergency services, or a crisis hotline immediately. "
        "If you can, move to a safer place and do not stay alone with harmful items. "
        "If you are in India, call Tele-MANAS: 14416 or 1-800-891-4416."
    )

def build_messages(conversation_id, new_message, emotion, limit=10):
    old_msgs = Message.query.filter_by(conversation_id=conversation_id).order_by(Message.id.desc()).limit(limit - 1).all()
    old_msgs = list(reversed(old_msgs))

    mood_instruction = {
        "sad": "The user seems sad. Respond warmly, gently, and supportively.",
        "happy": "The user seems happy. Respond in a positive and encouraging tone.",
        "anxious": "The user seems anxious. Respond calmly, reassuringly, and clearly.",
        "neutral": "The user seems neutral. Respond supportively and naturally."
    }.get(emotion, "Respond supportively.")

    messages = [
    {
        "role": "system",
        "content": (
            "You are a helpful mental health support chatbot. "
            "Give detailed answers when the user asks for them. "
            "If the user asks for a list, always provide the full list with all items completed. "
            "Do not stop midway."
            + mood_instruction
        )
    }
]

    for msg in old_msgs:
        messages.append({"role": "assistant" if msg.sender == "assistant" else "user", "content": msg.content})

    messages.append({"role": "user", "content": new_message})
    return messages

def ask_ollama(messages):
    url = f"{OLLAMA_BASE_URL}/api/chat"
    payload = {
        "model": OLLAMA_MODEL,
        "messages": messages,
        "stream": False,
        "options": {
            "temperature": 0.7,
            "num_predict": 500,
            "num_ctx": 4096
        }
    }

    r = requests.post(url, json=payload, timeout=120)
    r.raise_for_status()
    data = r.json()

    if "message" in data and "content" in data["message"]:
        return data["message"]["content"].strip()

    if "response" in data:
        return data["response"].strip()

    return "No response from model."

@app.route("/signup", methods=["POST"])
def signup():
    data = request.get_json() or {}
    username = data.get("username", "").strip()
    email = data.get("email", "").strip()
    password = data.get("password", "")

    if not username or not email or not password:
        return jsonify({"error": "Missing fields"}), 400

    if User.query.filter_by(username=username).first():
        return jsonify({"error": "Username already exists"}), 400

    if User.query.filter_by(email=email).first():
        return jsonify({"error": "Email already exists"}), 400

    user = User(username=username, email=email, password=generate_password_hash(password))
    db.session.add(user)
    db.session.commit()
    return jsonify({"message": "Signup successful"}), 200

@app.route("/login", methods=["POST"])
def login():
    data = request.get_json() or {}
    username = data.get("username", "").strip()
    password = data.get("password", "")

    user = User.query.filter_by(username=username).first()
    if user and check_password_hash(user.password, password):
        return jsonify({
            "message": "Login successful",
            "user_id": user.id,
            "username": user.username
        }), 200

    return jsonify({"error": "Invalid username or password"}), 401

@app.route("/chat-history", methods=["GET"])
def chat_history():
    user_id = request.args.get("user_id", type=int)
    if not user_id:
        return jsonify({"error": "user_id is required"}), 400

    conversation = Conversation.query.filter_by(user_id=user_id).order_by(Conversation.id.desc()).first()
    if not conversation:
        return jsonify({"chat_history": [], "conversation_id": None}), 200

    messages = Message.query.filter_by(conversation_id=conversation.id).order_by(Message.id.asc()).all()
    return jsonify({
        "chat_history": [
            {"sender": m.sender, "content": m.content, "emotion": m.emotion, "is_crisis": m.is_crisis}
            for m in messages
        ],
        "conversation_id": conversation.id
    }), 200

@app.route("/chat", methods=["POST"])
def chat():
    data = request.get_json() or {}
    user_id = data.get("user_id")
    conversation_id = data.get("conversation_id")
    message = data.get("message", "").strip()

    if not user_id or not message:
        return jsonify({"error": "Missing user_id or message"}), 400

    emotion = detect_emotion(message)
    crisis = detect_crisis(message)

    conversation = None
    if conversation_id:
        conversation = Conversation.query.filter_by(id=conversation_id, user_id=user_id).first()

    if conversation is None:
        conversation = Conversation.query.filter_by(user_id=user_id).order_by(Conversation.id.desc()).first()

    if conversation is None:
        conversation = Conversation(user_id=user_id, title="New Chat")
        db.session.add(conversation)
        db.session.commit()

    conversation_id = conversation.id

    user_msg = Message(
        conversation_id=conversation_id,
        sender="user",
        content=message,
        emotion=emotion,
        is_crisis=crisis
    )
    db.session.add(user_msg)
    db.session.commit()

    if crisis:
        reply = crisis_response()
        bot_msg = Message(
            conversation_id=conversation_id,
            sender="assistant",
            content=reply,
            emotion="crisis",
            is_crisis=True
        )
        db.session.add(bot_msg)
        db.session.commit()
        return jsonify({
            "reply": reply,
            "conversation_id": conversation_id,
            "emotion": emotion,
            "is_crisis": True
        }), 200

    try:
      reply = ask_ollama(build_messages(conversation_id, message, emotion, limit=10))
    except Exception as e:
      print("OLLAMA ERROR:", repr(e))
      return jsonify({"error": f"Ollama error: {str(e)}"}), 500

    bot_msg = Message(
        conversation_id=conversation_id,
        sender="assistant",
        content=reply,
        emotion=emotion,
        is_crisis=False
    )
    db.session.add(bot_msg)
    db.session.commit()

    return jsonify({
        "reply": reply,
        "conversation_id": conversation_id,
        "emotion": emotion,
        "is_crisis": False
    }), 200

if __name__ == "__main__":
    app.run(debug=True, threaded=True)