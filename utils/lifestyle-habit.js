// ค่าพฤติกรรม ดื่มสุรา / สูบบุหรี่ ที่เก็บเป็นสตริง "<ค่าหลัก>" หรือ "<ค่าหลัก> <รายละเอียด>"
// ตัวอย่าง: "ดื่มนานๆครั้ง 2-3 ครั้ง/ปี", "เลิกสูบได้ 4-5 สัปดาห์"
// ถ้าแก้รายการค่าที่ฟอร์มหน้าบ้าน ต้องแก้ไฟล์นี้ให้ตรงกับ frontend/src/utils/lifestyle-habit.js ด้วย

export const ALCOHOL_OPTIONS = {
    'ไม่ดื่ม':        { checkbox: 'ไม่ดื่ม', isYes: false },
    'เลิกดื่มได้':    { checkbox: 'ไม่ดื่ม', isYes: false },
    'ดื่มบางครั้ง':   { checkbox: 'ดื่ม',    isYes: true },
    'ดื่มนานๆครั้ง':  { checkbox: 'ดื่ม',    isYes: true },
    'ดื่ม':           { checkbox: 'ดื่ม',    isYes: true },
  }
  
  export const SMOKING_OPTIONS = {
    'ไม่สูบ':         { checkbox: 'ไม่สูบ', isYes: false },
    'เลิกสูบได้':     { checkbox: 'ไม่สูบ', isYes: false },
    'สูบบางครั้ง':    { checkbox: 'สูบ',    isYes: true },
    'สูบนานๆครั้ง':   { checkbox: 'สูบ',    isYes: true },
    'สูบ':            { checkbox: 'สูบ',    isYes: true },
  }
  
  // แยกค่าหลักกับรายละเอียด ใช้ key ที่ยาวที่สุดก่อน เพราะ 'ดื่ม' เป็น prefix ของ 'ดื่มบางครั้ง'
  function parseHabit(value, options) {
    const text = (value || '').trim()
    if (!text) return null
    const keys = Object.keys(options).sort((a, b) => b.length - a.length)
    const key = keys.find(k => text === k || text.startsWith(k + ' '))
    if (!key) return null
    return { key, detail: text.slice(key.length).trim(), ...options[key] }
  }
  
  export function parseAlcohol(value) {
    return parseHabit(value, ALCOHOL_OPTIONS)
  }
  
  export function parseSmoking(value) {
    return parseHabit(value, SMOKING_OPTIONS)
  }
  
  // ค่าที่ส่งให้ช่องติ๊กในใบ PE: 'ดื่ม' | 'ไม่ดื่ม' | null
  export function alcoholCheckbox(value) {
    return parseAlcohol(value)?.checkbox ?? null
  }
  
  // ค่าที่ส่งให้ช่องติ๊กในใบ PE: 'สูบ' | 'ไม่สูบ' | null
  export function smokingCheckbox(value) {
    return parseSmoking(value)?.checkbox ?? null
  }
  
  // smokingStatus ของ Patient / ใบรับรอง: 'YES' | 'NO' | null
  export function smokingStatusFromValue(value) {
    const parsed = parseSmoking(value)
    if (!parsed) return null
    return parsed.isYes ? 'YES' : 'NO'
  }
  
  // ใช้ในสถิติ: ค่าที่รู้จักใช้ isYes ของรายการ ค่าที่ไม่รู้จักใช้วิธีเดิม (ไม่อยู่ในลิสต์ยกเว้น = ใช่)
  const NO_WORDS = ['ไม่มี', 'ไม่', 'no', 'NO', '-', 'none']
  
  export function alcoholIsYes(value) {
    const parsed = parseAlcohol(value)
    if (parsed) return parsed.isYes
    const text = (value || '').trim()
    return text !== '' && !NO_WORDS.includes(text)
  }
  
  export function smokingIsYes(value) {
    const parsed = parseSmoking(value)
    if (parsed) return parsed.isYes
    const text = (value || '').trim()
    return text !== '' && !NO_WORDS.includes(text)
  }
  
  // ประกอบสตริงจากค่าที่เลือกและรายละเอียดที่กรอก
  // ดื่ม/สูบ เก็บเป็น "ดื่ม 2 ขวด/สัปดาห์" (จำนวน ประเภท/ความถี่), เลิกเก็บเป็น "เลิกสูบได้ 8 สัปดาห์" (จำนวน ความถี่)
  export const HABIT_TYPES = {
    'ดื่ม': ['ครั้ง', 'ขวด', 'แก้ว'],
    'สูบ': ['มวน', 'ซอง'],
  }
  
  // หน่วยความถี่ที่เลือกได้ในฟอร์ม
  export const HABIT_UNITS = ['วัน', 'สัปดาห์', 'เดือน', 'ปี']
  
  const ALL_TYPES = [...new Set(Object.values(HABIT_TYPES).flat())]
  
  export function formatHabit(key, amount, unit, type) {
    if (!key) return ''
    const value = (amount || '').trim()
    if (!value) return key
    if (HABIT_TYPES[key]) {
      const t = type || HABIT_TYPES[key][0]
      return `${key} ${value} ${t}/${unit || HABIT_UNITS[0]}`
    }
    return unit ? `${key} ${value} ${unit}` : `${key} ${value}`
  }
  
  // แยกรายละเอียดกลับเป็น จำนวน / ประเภท / ความถี่ ใช้ตอนโหลดค่าเดิมมาเติมฟอร์ม
  // รองรับ "2 ขวด/สัปดาห์", "6 ครั้ง/สัปดาห์", "6/สัปดาห์" (ไม่มีประเภท) และ "8 สัปดาห์" (เลิก)
  // ถ้าแยกไม่ได้ จะเก็บทั้งข้อความไว้ในช่องจำนวน
  export function splitHabitDetail(detail) {
    const text = (detail || '').trim()
    const freq = text.match(/^(.+?)(?: (\S+))?\/(\S+)$/)
    if (freq && HABIT_UNITS.includes(freq[3]) && (!freq[2] || ALL_TYPES.includes(freq[2]))) {
      return { amount: freq[1].trim(), type: freq[2] || '', unit: freq[3] }
    }
    const parts = text.split(/\s+/)
    const last = parts[parts.length - 1]
    if (parts.length > 1 && HABIT_UNITS.includes(last)) {
      return { amount: parts.slice(0, -1).join(' '), type: '', unit: last }
    }
    return { amount: text, type: '', unit: HABIT_UNITS[0] }
  }
  