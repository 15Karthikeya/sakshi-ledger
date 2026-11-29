import type { Lang } from "../domain/types";

// Visible controls and recovery messages share the same language as spoken replies.
const text = {
  "Saving entry": ["???? ?????????", "???? ?? ??? ??"],
  "Outcome uncertain": ["????? ?????? ?????????????", "????????? ?? ?????? ?????? ???? ??"],
  "Awaiting authorization": ["?? ?????? ????", "???? ?????? ?? ???????"],
  "Incomplete entry": ["??????? ???? ??????", "??? ??????? ???? ??"],
  "Review required": ["??????? ????????????", "????? ??????"],
  "Original transaction": ["????? ????? ?????", "??? ?????????"],
  "Unfinished request": ["? ???????? ???? ????????????", "?? ?????? ????? ??"],
  "Continue request": ["????????????", "???? ????"],
  "Assistance setup needed": ["?????? ????? ???????? ??? ?????? ??????. ????? ????????????? ???? ?????? ???????? ?????? ?????????.", "????? ???? ???? ??? ????? ???? ??? ??? ????? ???? ?? ????? ?????? ????? ??????"],
  "Assistance not ready": ["????? ????????? ?????????? ????. ?? ?????? ?????? ????. ????? ????????????? ???? ?????? ???????? ?????? ?????????.", "?????? ??? ?????? ???? ??? ???? ???? ???? ??? ??? ????? ???? ?? ????? ?????? ????? ??????"],
  "Conversation disconnected": ["?????? ??????. ????? ?????? ???? ???? ????????; ?????????? ????? ?????? ????.", "?????? ?? ??? ??? ????? ?? ???? ?????; ????? ????????? ???? ???"],
  "Conversation send failed": ["?????? ??????? ?????????. ?? ?????? ?????? ????; ????? ?????????????.", "????? ?????? ?? ????, ??? ???? ???? ???? ???? ???? ??; ??? ????? ?????"],
  "Speech not ready": ["???????? ??? ???????? ????. ???? ?????? ???? ???????? ?????? ?????????.", "????? ?? ???? ????? ???? ??? ????? ?? ?????? ????? ??????"],
  "Review again": ["??????? ????? ?????????? ?????? ???????. ??? ?????? ????????????.", "????????? ?????? ?????? ?????? ???? ?????? ?????? ???????? ???? ?????"],
  "Reconnect for audio": ["??????? ??????? ???? ???????? ????? ??????.", "???? ?? ???? ?? ??? ?????? ??? ???????"],
  "Reconnecting": ["????? ??????????", "??? ???? ??? ??"],
  "Interrupted": ["??????? ????????", "???? ???? ???"],
  "Conversation connected": ["?????? ?????????????", "?????? ????? ??? ??"],
  "Offline compatibility": ["?????? ???????? ??????", "????? ?????? ?????"],
  "Use model assistance": ["??????? ????? ??????", "??? ?? ??? ???"],
  "Use offline compatibility": ["?????? ???????? ?????? ??????", "????? ?????? ????? ?????"],
  "Mute microphone": ["?????????? ?????", "??????????? ??? ????"],
  "Stop reply": ["??????? ?????", "???? ?????"],
  "Saved": ["???? ??????", "???? ?? ???"],
  "Cancelled": ["????? ??????", "???? ?? ???"],
  "Please confirm": ["??????? ?????? ???????", "?????? ?????? ???"],

  "Voice wage notebook": ["వాయిస్ జీతం నోట్‌బుక్", "आवाज़ से मज़दूरी का हिसाब"],
  Ready: ["సిద్ధం", "तैयार"],
  Connecting: ["అనుసంధానమవుతోంది", "जुड़ रहा है"],
  Listening: ["వింటోంది", "सुन रहा है"],
  Thinking: ["ఆలోచిస్తోంది", "सोच रहा है"],
  Speaking: ["చెబుతోంది", "बोल रहा है"],
  "Voice unavailable": ["వాయిస్ అందుబాటులో లేదు", "आवाज़ उपलब्ध नहीं"],
  "Review entry": ["నమోదును సరిచూసుకోండి", "प्रविष्टि जाँचें"],
  "Recorded on": ["నమోదు సమయం", "दर्ज किया गया"],
  "Entry ID": ["నమోదు గుర్తింపు", "प्रविष्टि आईडी"],
  "Query date clarification": [
    "ఏ తేదీల లెక్కలు కావాలి? గత ఐదు రోజులు, గత నెల లేదా మొదటి, చివరి తేదీలు చెప్పండి.",
    "कौन सी तारीखों का हिसाब चाहिए? पिछले पाँच दिन, पिछला महीना या शुरू और अंत की तारीख बताएँ।",
  ],

  "Total earned": ["మొత్తం సంపాదన", "कुल कमाई"],
  "Recent updates": ["ఇటీవలి లావాదేవీలు", "हाल के लेन-देन"],
  "Expand voice": ["వాయిస్ విస్తరించండి", "वॉइस खोलें"],
  "Collapse voice": ["వాయిస్ కుదించండి", "वॉइस समेटें"],
  Apply: ["వర్తింపజేయండి", "लागू करें"],
  "Transaction details": ["లావాదేవీ వివరాలు", "लेन-देन का विवरण"],
  "Close details": ["వివరాలు మూసివేయండి", "विवरण बंद करें"],
  "1 week": ["1 వారం", "1 सप्ताह"],
  "2 weeks": ["2 వారాలు", "2 सप्ताह"],
  "3 weeks": ["3 వారాలు", "3 सप्ताह"],
  "1 month": ["1 నెల", "1 महीना"],
  "2 months": ["2 నెలలు", "2 महीने"],
  "1 year": ["1 సంవత్సరం", "1 साल"],

  "More options": ["మరిన్ని ఎంపికలు", "और विकल्प"],
  "Include each transaction": ["ప్రతి లావాదేవీ చేర్చండి", "हर लेन-देन शामिल करें"],
  "Show my name": ["నా పేరు చూపించండి", "मेरा नाम दिखाएँ"],

  "To collect": ["రావాల్సిన మొత్తం", "लेना बाकी"],
  "Received so far": ["ఇప్పటివరకు అందినది", "अब तक मिले"],
  "All saved records": ["సేవ్ చేసిన అన్ని లెక్కలు", "सभी दर्ज हिसाब"],
  "Your conversation": ["మీ సంభాషణ", "आपकी बातचीत"],
  "Voice control": ["వాయిస్ నియంత్రణ", "आवाज़ नियंत्रण"],
  Speak: ["మాట్లాడండి", "बोलिए"],
  "Speak naturally": ["సహజంగా మాట్లాడండి", "आसानी से बोलिए"],
  "Tell Sakshi about your work or a payment.": [
    "మీ పని లేదా అందిన డబ్బు గురించి చెప్పండి.",
    "अपने काम या मिले पैसों के बारे में बताइए।",
  ],
  You: ["మీరు", "आप"],
  "All time": ["అన్ని రోజులు", "पूरे समय का"],
  "This month": ["ఈ నెల", "इस महीने"],
  "Last 30 days": ["గత 30 రోజులు", "पिछले 30 दिन"],
  "Choose dates": ["తేదీలు ఎంచుకోండి", "तारीखें चुनें"],
  "Show records for": ["ఈ కాలపు లెక్కలు", "इस अवधि का हिसाब"],
  "All employers": ["యజమానులందరూ", "सभी मालिक"],
  "Back to employers": ["యజమానుల జాబితాకు", "मालिकों की सूची पर वापस"],
  "Search employers": ["యజమాని పేరు వెతకండి", "मालिक का नाम खोजें"],
  "No matching employers": ["ఆ పేరుతో యజమాని లేరు", "इस नाम का मालिक नहीं मिला"],
  Transactions: ["లావాదేవీలు", "लेन-देन"],
  "Work recorded": ["పని నమోదు", "काम दर्ज हुआ"],
  Remaining: ["మిగిలినది", "बाकी"],
  "Read replies aloud": ["జవాబులు చదివి వినిపించండి", "जवाब बोलकर सुनाएँ"],
  "Reply voice privacy": [
    "పేర్లు, మొత్తాలతో సహా జవాబులు చదవడానికి వాయిస్ సేవకు వెళ్ళవచ్చు.",
    "जवाब सुनाने के लिए नाम और रकम सहित टेक्स्ट वॉइस सेवा को भेजा जा सकता है।",
  ],
  "Help understand my words": [
    "నా మాటలను అర్థం చేసుకోవడంలో సహాయం",
    "मेरी बात समझने में मदद",
  ],
  "Word help privacy": [
    "మెరుగ్గా అర్థం చేసుకోవడానికి మీ మాటలు, యజమానుల పేర్లు, ప్రస్తుత నమోదు AI సేవకు పంపవచ్చు. ఆపినా సాధారణ నమోదు పనిచేస్తుంది.",
    "बेहतर समझ के लिए आपकी बात, मालिकों के नाम और मौजूदा प्रविष्टि AI सेवा को भेजे जा सकते हैं। बंद होने पर भी सामान्य हिसाब चलता है।",
  ],
  "On this device": ["ఈ పరికరంలో", "इस डिवाइस पर"],
  "Try with sample records": ["నమూనా లెక్కలతో ప్రయత్నించండి", "नमूना हिसाब से कोशिश करें"],
  "Statement preview": ["వివరాల ముందుచూపు", "विवरण का पूर्वावलोकन"],
  "Choose employer and period, then save or share.": [
    "యజమాని, కాలం ఎంచుకుని సేవ్ చేయండి లేదా పంచుకోండి.",
    "मालिक और अवधि चुनें, फिर सेव या साझा करें।",
  ],
  "New messages": ["కొత్త సందేశాలు", "नए संदेश"],
  "Continue speaking": ["మాట్లాడటం కొనసాగించండి", "बोलते रहें"],

  "View ledger": ["లెక్కలు చూడండి", "हिसाब देखें"],
  Ledger: ["లెక్కలు", "हिसाब"],
  "Start voice conversation": ["వాయిస్ సంభాషణ ప్రారంభించండి", "वॉइस बातचीत शुरू करें"],
  "End voice conversation": ["వాయిస్ సంభాషణ ముగించండి", "वॉइस बातचीत समाप्त करें"],
  "Live voice active": [
    "మైక్ ఆన్‌లో ఉంది. మాట్లాడండి; ఆపడానికి సంభాషణ ముగించండి.",
    "माइक चालू है। बोलें; रोकने के लिए बातचीत समाप्त करें।",
  ],
  "Live voice privacy": [
    "ఈ సంభాషణలో మైక్ LiveKit ద్వారా ఎంచుకున్న వాయిస్ సేవలకు వెళ్తుంది. మీ మాటలు, అవసరమైన యజమాని పేర్లు, జీతం వివరాలు AI మోడల్‌కు వెళ్తాయి; జవాబులు వాయిస్ సేవకు వెళ్తాయి. రికార్డులు ఈ పరికరంలోనే ఉంటాయి. ముగిస్తే మైక్ ఆగుతుంది.",
    "इस बातचीत में माइक LiveKit के ज़रिए चुनी गई वॉइस सेवाओं को भेजा जाता है। आपकी बातें और ज़रूरी नियोक्ता व मज़दूरी विवरण AI मॉडल को, और जवाब वॉइस सेवा को जाते हैं। रिकॉर्ड इस डिवाइस में रहते हैं। समाप्त करने पर माइक बंद होगा.",
  ],
  "Live voice failed": [
    "సంభాషణ కనెక్ట్ కాలేదు. మళ్ళీ ప్రయత్నించండి లేదా టైప్ చేయండి.",
    "बातचीत कनेक्ट नहीं हुई। फिर कोशिश करें या लिखें।",
  ],
  "Allow cloud understanding": [
    "క్లౌడ్‌లో అర్థం చేసుకోవడానికి అనుమతించండి",
    "क्लाउड में समझने की अनुमति दें",
  ],
  "Understanding privacy": [
    "మీ మాటల టెక్స్ట్, యజమానుల పేర్లు, ప్రస్తుత డ్రాఫ్ట్ మోడల్ సేవకు వెళ్తాయి. మొత్తం లెడ్జర్ పంపము. ఆపితే స్థానిక పద్ధతి పనిచేస్తుంది.",
    "आपका लिखा या बोला टेक्स्ट, मालिकों के नाम और मौजूदा ड्राफ्ट मॉडल सेवा को भेजे जाते हैं। पूरा खाता नहीं भेजा जाता। बंद करने पर स्थानीय समझ काम करती है।",
  ],
  "Local understanding active": ["స్థానికంగా అర్థం చేసుకుంటోంది", "स्थानीय समझ सक्रिय है"],
  "Cloud understanding active": [
    "క్లౌడ్ సహాయంతో అర్థం చేసుకుంటోంది",
    "क्लाउड की सहायता से समझ सक्रिय है",
  ],
  "Readback permission": [
    "వినడానికి సెట్టింగ్‌లలో జవాబులు చదివి వినిపించడం అనుమతించండి. పేర్లు, వేతనాలు వాయిస్ సేవకు వెళ్ళవచ్చు.",
    "सुनने के लिए सेटिंग में जवाब बोलकर सुनाने की अनुमति दें। नाम और मज़दूरी वॉइस सेवा को भेजे जा सकते हैं।",
  ],
  "Try browser voice": ["బ్రౌజర్ వాయిస్ ప్రయత్నించండి", "ब्राउज़र वॉइस आज़माएँ"],
  "Allow cloud readback": [
    "క్లౌడ్‌లో జవాబులు చదవడానికి అనుమతించండి",
    "क्लाउड में जवाब पढ़ने की अनुमति दें",
  ],
  "Cloud readback privacy": [
    "ఆపితే జవాబులు తెరపై మాత్రమే కనిపిస్తాయి. అనుమతిస్తే పేర్లు, జీతం మొత్తాలతో సహా జవాబులు ఎంచుకున్న వాయిస్ సేవకు లేదా బ్రౌజర్ వాయిస్ సేవకు వెళ్తాయి. ఎప్పుడైనా ఆపవచ్చు.",
    "बंद होने पर जवाब केवल स्क्रीन पर दिखेंगे। अनुमति देने पर नाम और मज़दूरी सहित जवाब चुनी गई वॉइस सेवा या ब्राउज़र वॉइस सेवा को जाते हैं। कभी भी बंद कर सकते हैं.",
  ],
  Language: ["భాష", "भाषा"],
  Settings: ["సెట్టింగ్‌లు", "सेटिंग"],
  From: ["నుంచి", "से"],
  To: ["వరకు", "तक"],
  Employer: ["యజమాని", "मालिक"],
  Worker: ["కార్మికుని పేరు", "कर्मचारी"],
  Date: ["తేదీ", "तारीख"],
  Amount: ["మొత్తం", "रकम"],
  Description: ["వివరణ", "विवरण"],
  Earned: ["సంపాదించినది", "कमाई"],
  Received: ["అందుకున్నది", "मिले"],
  Paid: ["చెల్లించినది", "भुगतान"],
  Balance: ["మిగిలిన మొత్తం", "शेष"],
  Pending: ["రావాల్సినది", "बाकी"],
  Advance: ["ముందుగా అందుకున్నది", "अग्रिम"],
  Settled: ["లెక్క సరిపోయింది", "हिसाब बराबर"],
  "Opening balance": ["ప్రారంభ బాకీ", "शुरुआती शेष"],
  "Closing balance": ["చివరి బాకీ", "अंतिम शेष"],
  "Period earned": ["ఈ కాలంలో సంపాదించినది", "इस अवधि की कमाई"],
  "Period received": ["ఈ కాలంలో అందుకున్నది", "इस अवधि में मिले"],
  "Wage statement": ["వేతన వివరాలు", "मज़दूरी विवरण"],
  Period: ["కాలం", "अवधि"],
  "Generated on": ["తయారు చేసిన తేదీ", "बनाने की तारीख"],
  Work: ["పని", "काम"],
  Cleaning: ["శుభ్రపరిచే పని", "सफ़ाई"],
  Cooking: ["వంట పని", "खाना बनाना"],
  Driving: ["డ్రైవింగ్", "गाड़ी चलाना"],
  Correction: ["సవరణ", "सुधार"],
  Reversal: ["రద్దు నమోదు", "उलटी प्रविष्टि"],
  "Payment received": ["చెల్లింపు అందింది", "भुगतान मिला"],
  "Worker notice": [
    "కార్మికుడు నిర్వహించిన రికార్డు. యజమాని ధృవీకరించి ఉండకపోవచ్చు.",
    "कर्मचारी द्वारा रखा गया रिकॉर्ड। मालिक ने इसकी पुष्टि नहीं की होगी।",
  ],
  "Hear explanation": ["వివరణ వినండి", "विवरण सुनें"],
  "Stop speech": ["మాట ఆపండి", "आवाज़ रोकें"],
  "Speech unavailable": [
    "ప్రస్తుతం వినిపించలేకపోతున్నాం. వివరాలు తెరపై ఉన్నాయి.",
    "अभी आवाज़ उपलब्ध नहीं है। विवरण स्क्रीन पर है।",
  ],
  "Share on WhatsApp": ["WhatsAppలో పంచుకోండి", "WhatsApp पर साझा करें"],
  "Save PDF": ["PDFగా సేవ్ చేయండి", "PDF सेव करें"],
  "Print help": [
    "ప్రింట్ తెరలో PDFగా సేవ్ చేయండి. WhatsAppలో ముసాయిదా తెరుస్తాం; పంపే ముందు చూసుకోండి.",
    "प्रिंट में PDF के रूप में सेव करें। WhatsApp पर मसौदा खुलेगा; भेजने से पहले जाँचें।",
  ],
  "Invalid range": [
    "ముగింపు తేదీ ప్రారంభ తేదీ కంటే ముందుగా ఉండకూడదు.",
    "अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती।",
  ],
  "No records": [
    "ఇంకా రికార్డులు లేవు. మాట్లాడండి తెరలో మొదటి నమోదు చేయండి.",
    "अभी रिकॉर्ड नहीं हैं। बोलें स्क्रीन पर पहली प्रविष्टि जोड़ें।",
  ],
  "Remaining wages": ["రావాల్సిన మొత్తం వేతనం", "कुल बाकी मज़दूरी"],
  "As of": ["ఈ తేదీ నాటికి", "इस तारीख तक"],
  "Employer details": ["యజమాని గుర్తింపు, ఇతర పేర్లు", "मालिक की पहचान और दूसरे नाम"],
  "Identifying label": ["గుర్తింపు (ఉదా: వీధి పేరు)", "पहचान (जैसे मोहल्ला)"],
  Aliases: ["ఇతర పేర్లు (కామాలతో విడదీయండి)", "दूसरे नाम (कॉमा से अलग करें)"],
  "Save details": ["వివరాలు సేవ్ చేయండి", "विवरण सेव करें"],
  Correct: ["సరిచేయండి", "सुधारें"],
  "Replace entry": ["నమోదును సవరించండి", "प्रविष्टि बदलें"],
  "Reverse entry": ["నమోదును రద్దు చేయండి", "प्रविष्टि उलटें"],
  "Reverse confirm": [
    "ఈ నమోదును రద్దు చేయాలా? అసలు నమోదు చరిత్రలో ఉంటుంది.",
    "इस प्रविष्टि को उलटें? मूल रिकॉर्ड इतिहास में रहेगा।",
  ],
  "Replace confirm": [
    "కొత్త మొత్తం, తేదీతో ఈ నమోదును సవరించాలా?",
    "नई रकम और तारीख से इस प्रविष्टि को बदलें?",
  ],
  "Invalid entry": [
    "సున్నా కంటే ఎక్కువ మొత్తం, సరైన తేదీ ఇవ్వండి. భవిష్యత్తు తేదీ వద్దు.",
    "शून्य से बड़ी रकम और सही तारीख दें। भविष्य की तारीख नहीं।",
  ],
  "Save error": [
    "సేవ్ కాలేదు. లెక్కలు చూసి మళ్లీ ప్రయత్నించండి.",
    "सेव नहीं हुआ। हिसाब जाँचकर फिर कोशिश करें।",
  ],
  "Storage error": [
    "ఈ బ్రౌజర్‌లో రికార్డులు తెరవలేకపోయాం. ఇతర Sakshi ట్యాబ్‌లు మూసి మళ్లీ ప్రయత్నించండి.",
    "इस ब्राउज़र में रिकॉर्ड नहीं खुल सके। दूसरे Sakshi टैब बंद कर फिर कोशिश करें।",
  ],
  Retry: ["మళ్లీ ప్రయత్నించండి", "फिर कोशिश करें"],
  Cancel: ["రద్దు", "रद्द करें"],
  "Not saved": ["ఇంకా సేవ్ కాలేదు", "अभी सेव नहीं हुआ"],
  Heard: ["విన్నది", "सुना"],
  "Change hint": [
    "తప్పు ఉంటే సరైన మొత్తం, పేరు లేదా తేదీ చెప్పండి లేదా టైప్ చేయండి.",
    "गलत हो तो सही रकम, नाम या तारीख बोलें या लिखें।",
  ],
  "Recent activity": ["ఇటీవలి నమోదులు", "हाल की प्रविष्टियाँ"],
  "No entries": ["మొదటి పని లేదా చెల్లింపు నమోదు చేయండి.", "पहला काम या भुगतान दर्ज करें।"],
  "Practice examples": ["సాధన ఉదాహరణలు", "अभ्यास के उदाहरण"],
  "Try practice": ["సాధన చేయండి", "अभ्यास करें"],
  "Exit practice": ["నిజమైన లెక్కలకు వెళ్లండి", "असली हिसाब पर लौटें"],
  "Practice notice": [
    "సాధన మాత్రమే. ఈ నమోదులు నిజమైన లెక్కల్లో సేవ్ కావు.",
    "केवल अभ्यास। ये प्रविष्टियाँ असली हिसाब में सेव नहीं होंगी।",
  ],
  "Practice help": [
    "పని, చెల్లింపు, బాకీ, వివరాలు క్రమంగా ప్రయత్నించండి. సేవ్ ముందు ధృవీకరించండి.",
    "काम, भुगतान, बाकी और विवरण आज़माएँ। सेव करने से पहले पुष्टि करें।",
  ],
  "Practice work": ["పని నమోదు", "काम दर्ज करें"],
  "Practice payment": ["చెల్లింపు నమోదు", "भुगतान दर्ज करें"],
  "Practice balance": ["బాకీ అడగండి", "बाकी पूछें"],
  "Practice statement": ["వివరాలు అడగండి", "विवरण माँगें"],
  "Employer count": ["బాకీ ఉన్న యజమానులు", "बाकी वाले मालिक"],
  "Pending change": ["ఈ నమోదుతో బాకీ పెరుగుదల", "इस प्रविष्टि से बाकी में वृद्धि"],
  "Type command": ["మీ నమోదు టైప్ చేయండి", "अपनी प्रविष्टि लिखें"],
  Waiting: ["మీ మాటలను అర్థం చేసుకుంటోంది…", "आपकी बात समझ रही हूँ…"],
  "Permission waiting": ["మైక్రోఫోన్ సిద్ధమవుతోంది…", "माइक्रोफ़ोन तैयार हो रहा है…"],
  "No speech": [
    "మాటలు వినిపించలేదు. మళ్లీ మాట్లాడండి లేదా టైప్ చేయండి.",
    "आवाज़ नहीं सुनी। फिर बोलें या लिखें।",
  ],
  "Mic error": [
    "మాటలు వినలేకపోయాం. మైక్రోఫోన్ అనుమతి చూసుకోండి లేదా టైప్ చేయండి.",
    "आवाज़ नहीं सुन सके। माइक्रोफ़ोन अनुमति जाँचें या लिखें।",
  ],
  "Mic unavailable": [
    "మైక్రోఫోన్ అందుబాటులో లేదు. కింద టైప్ చేయండి.",
    "माइक्रोफ़ोन उपलब्ध नहीं है। नीचे लिखें।",
  ],
  "Mic denied": [
    "మైక్రోఫోన్ అనుమతి లేదు. బ్రౌజర్ సెట్టింగ్‌లలో అనుమతించండి లేదా టైప్ చేయండి.",
    "माइक्रोफ़ोन की अनुमति नहीं है। ब्राउज़र सेटिंग में अनुमति दें या लिखें।",
  ],
  "Voice timings": ["వాయిస్ సమయాలు", "आवाज़ के समय"],
  "Timing help": [
    "మిల్లీసెకన్లు. ఈ పరికరంలో కొలిచినవి మాత్రమే; చివరి 200 నమూనాలు.",
    "मिलीसेकंड। केवल इस उपकरण पर मापे गए, अंतिम 200 नमूने।",
  ],
  "Your name": ["వివరాల్లో మీ పేరు", "विवरण में आपका नाम"],
  "Cloud privacy": [
    "మాటలను అర్థం చేసుకోవడానికి ఆడియో క్లౌడ్ సేవకు పంపుతాం. Sakshi ఆడియోను నిల్వ చేయదు.",
    "आवाज़ समझने के लिए ऑडियो क्लाउड सेवा को जाता है। Sakshi ऑडियो नहीं रखता।",
  ],
  "Browser privacy": [
    "బ్రౌజర్ వాయిస్ సేవ క్లౌడ్ వాడవచ్చు. టైపింగ్‌కు వాయిస్ సేవ అవసరం లేదు.",
    "ब्राउज़र की आवाज़ सेवा क्लाउड इस्तेमाल कर सकती है। लिखने के लिए आवाज़ सेवा ज़रूरी नहीं।",
  ],
  "Local records": [
    "లెక్కలు ఈ పరికరం, ఈ బ్రౌజర్‌లోనే ఉన్నాయి. బ్రౌజర్ డేటా తొలగిస్తే పోతాయి. ముఖ్యమైన వివరాలను PDFగా దాచుకోండి. PDF నుంచి తిరిగి దిగుమతి లేదు.",
    "हिसाब इसी उपकरण और ब्राउज़र में है। ब्राउज़र डेटा मिटाने से रिकॉर्ड मिटेंगे। ज़रूरी विवरण PDF में रखें। PDF से रिकॉर्ड वापस आयात नहीं होते।",
  ],
  "Delete all": ["నా రికార్డులన్నీ తొలగించండి", "मेरे सभी रिकॉर्ड मिटाएँ"],
  "Delete confirm": [
    "ఈ ఫోన్‌లోని రికార్డులన్నీ శాశ్వతంగా తొలగించాలా? తిరిగి పొందలేరు.",
    "इस फ़ोन के सभी रिकॉर्ड हमेशा के लिए मिटाएँ? वापस नहीं मिलेंगे।",
  ],
  "Delete error": [
    "రికార్డులు తొలగించలేకపోయాం. మళ్లీ ప్రయత్నించండి.",
    "रिकॉर्ड नहीं मिट सके। फिर कोशिश करें।",
  ],
  "Microphone consent": ["మైక్రోఫోన్ వాడాలా?", "माइक्रोफ़ोन इस्तेमाल करें?"],
  "Consent help": [
    "బటన్ నొక్కి మాట్లాడినప్పుడు మాత్రమే వింటాం. డబ్బు లెక్కలు ఈ పరికరంలోనే జరుగుతాయి.",
    "बटन दबाकर बोलने पर ही सुनते हैं। पैसे का हिसाब इसी उपकरण पर होता है।",
  ],
  "Not now": ["ఇప్పుడు వద్దు", "अभी नहीं"],
  Allow: ["అనుమతించండి", "अनुमति दें"],
  "Skip to content": ["విషయానికి వెళ్లండి", "मुख्य सामग्री पर जाएँ"],
  "Main navigation": ["ప్రధాన విభాగాలు", "मुख्य नेविगेशन"],
  "Offline notice": [
    "ఇంటర్నెట్ లేదు. టైప్ చేసి స్థానిక లెక్కలు వాడవచ్చు; క్లౌడ్ వాయిస్ పనిచేయదు.",
    "इंटरनेट नहीं है। लिखकर स्थानीय हिसाब चला सकते हैं; क्लाउड आवाज़ उपलब्ध नहीं है।",
  ],
  "Share error": [
    "WhatsApp తెరవలేకపోయాం. బ్రౌజర్ పాపప్ అనుమతులు చూసుకోండి లేదా PDF సేవ్ చేయండి.",
    "WhatsApp नहीं खुला। ब्राउज़र पॉपअप अनुमति जाँचें या PDF सेव करें।",
  ],
  "Mic busy": [
    "ముందటి మైక్రోఫోన్ అభ్యర్థన ముగియాలి. అనుమతి సందేశాన్ని పూర్తి చేసి మళ్లీ ప్రయత్నించండి.",
    "पिछला माइक्रोफ़ोन अनुरोध बाकी है। अनुमति संदेश पूरा कर फिर कोशिश करें।",
  ],
  "Loading records": ["రికార్డులు తెరుస్తున్నాం…", "रिकॉर्ड खुल रहे हैं…"],
} as const;
export type UIKey = keyof typeof text;
const english: Partial<Record<UIKey, string>> = {
  "Query date clarification":
    "Which dates should I check? Say last five days, last month, or a start and end date.",

  "Reply voice privacy":
    "Replies, including names and amounts, may be sent to a voice service to read aloud.",
  "Word help privacy":
    "Sends your words, employer names and current entry to an AI service for better understanding. Basic recording still works when this is off.",

  "Live voice active":
    "Microphone is on. Speak naturally; end the conversation to stop capture.",
  "Live voice privacy":
    "For this conversation your microphone streams through LiveKit to the configured speech services. Your words and relevant employer, draft and wage details reach the AI model; replies reach the speech service. Records remain on this device. Ending the conversation stops capture.",
  "Live voice failed":
    "Could not connect the voice conversation. Retry or type your entry.",
  "Understanding privacy":
    "Sends your text, employer names and the current draft to the configured model service. Your full ledger stays on this device. Turn off to use local understanding. Available when a model is configured.",
  "Readback permission":
    "To hear this, enable Read replies aloud in Settings. Names and wage amounts may be sent to the voice service.",
  "Cloud readback privacy":
    "Off by default: replies appear on screen. When enabled, replies including employer names and wage amounts may be sent to the configured speech service or your browser's voice service. Turn off anytime to stop playback and future requests.",
  "Share error": "Could not open WhatsApp. Allow popups or save a PDF instead.",
  "Mic busy":
    "The previous microphone request is still pending. Finish its permission prompt, then try again.",
  "Loading records": "Opening your records…",
};
const englishDefaults = {
  "Worker notice":
    "Worker-maintained record. The employer may not have verified it.",
  "Period earned": "Earned in this period",
  "Period received": "Received in this period",
  "Remaining wages": "Total remaining wages",
  "Not saved": "Not saved yet",
  "Employer count": "Employers with pending wages",
  Waiting: "Understanding your words…",
  "Permission waiting": "Preparing microphone…",
  "No speech": "No speech heard. Try again or type below.",
  "Mic error": "Could not hear you. Check microphone access or type below.",
  "Mic unavailable": "Microphone unavailable. Type below.",
  "Mic denied":
    "Microphone permission denied. Enable it in browser settings or type below.",
  "Save error": "Could not save. Check your ledger before trying again.",
  "Storage error": "Could not open records. Close other Sakshi tabs and retry.",
  "Delete confirm":
    "Permanently delete ALL records on this phone? This cannot be undone.",
  "Delete error": "Could not delete your records. Please try again.",
  "Invalid range": "Choose an end date on or after the start date.",
  "Invalid entry":
    "Enter a positive amount and a valid date, no later than today.",
  "Reverse confirm": "Reverse this entry? The original stays in your history.",
  "Replace confirm": "Replace this entry with the new amount and date?",
  "No records": "No records yet. Add your first entry on Speak.",
  "No entries": "Record your first work or payment.",
  "Change hint":
    "To correct this, say or type the right amount, employer, or date.",
  "Print help":
    "Choose Save as PDF in the print dialog. WhatsApp opens a draft; review it before sending.",
  "Speech unavailable":
    "Speech is unavailable. The explanation is shown on screen.",
  "Practice notice":
    "Practice only. These entries are separate from your real records.",
  "Practice help":
    "Try work, payment, balance, then statement. Confirm before saving.",
  "Practice work": "Record work",
  "Practice payment": "Record payment",
  "Practice balance": "Ask balance",
  "Practice statement": "Ask for statement",
  "Try practice": "Try practice mode",
  "Type command": "Type your entry",
  Aliases: "Aliases (comma separated)",
  "Cloud privacy":
    "Audio is sent to a cloud service for recognition. Sakshi does not retain audio.",
  "Browser privacy":
    "Browser speech may use the vendor’s cloud. Typing does not need a voice service.",
  "Local records":
    "Records live only on this device and browser. Clearing browser data removes them. Save important statements as PDFs. PDFs cannot restore the notebook.",
  "Your name": "Your name on statements",
  "Timing help": "Milliseconds, measured on this device; latest 200 samples.",
  "Delete all": "Delete all my records",
  "Microphone consent": "Use your microphone?",
  "Consent help":
    "Sakshi listens when you tap to speak. Money calculations happen on this device.",
  "Offline notice":
    "You’re offline. Typing and local records work; cloud voice is unavailable.",
} as Partial<Record<UIKey, string>>;
export function ui(lang: Lang) {
  return (key: UIKey): string =>
    lang === "en-IN"
      ? (english[key] ?? englishDefaults[key] ?? key)
      : text[key][lang === "te-IN" ? 0 : 1];
}

export function workLabel(lang: Lang, work: string): string {
  return Object.hasOwn(text, work) ? ui(lang)(work as UIKey) : work;
}
