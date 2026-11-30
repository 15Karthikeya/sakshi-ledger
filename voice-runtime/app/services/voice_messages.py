"""Localized infrastructure feedback, never natural-language intent routing."""

MESSAGES = {
    "repeat": ("I couldn't hear that clearly. Please say it again.", "సరిగ్గా వినిపించలేదు. మళ్ళీ చెప్పండి.", "ठीक से सुनाई नहीं दिया। फिर से कहिए।"),
    "waiting": ("Please wait a moment. I'll continue your request.", "కొంచెం ఆగండి. మీ మాటను కొనసాగిస్తాను.", "थोड़ा रुकिए। मैं आपकी बात आगे बढ़ाऊँगी।"),
    "large": ("That was a lot at once. Please tell me one part at a time.", "ఒకేసారి చాలా విషయాలు చెప్పారు. ఒక్కో విషయం చెప్పండి.", "एक साथ बहुत बातें हैं। एक बार में एक बात बताइए।"),
    "unavailable": ("I can't connect right now. Your notebook is safe. You can try again later.", "ఇప్పుడు కనెక్ట్ కావడం లేదు. మీ లెక్కలు భద్రంగా ఉన్నాయి. కాసేపటికి మళ్ళీ ప్రయత్నించండి.", "अभी जुड़ नहीं पा रही हूँ। आपका हिसाब सुरक्षित है। थोड़ी देर बाद फिर कोशिश करें।"),
    "review": ("Let's review this again before saving.", "సేవ్ చేసే ముందు మళ్ళీ సరిచూద్దాం.", "सहेजने से पहले फिर से देख लेते हैं।"),
}


def voice_message(key, language):
    index = {"te": 1, "hi": 2}.get(language.split("-")[0], 0)
    return MESSAGES[key][index]
