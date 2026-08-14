import PDFDocument from 'pdfkit'
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'
import { fontPaths, validateAssets } from '../config/pdf.config.js'
import bwipjs from 'bwip-js';

// ค่าคงที่สำหรับการแปลงหน่วย
const MM_TO_PT = 2.83465

// ขนาดกระดาษและสติกเกอร์
const PAPER = {
    width: 80 * MM_TO_PT,
    height: 30 * MM_TO_PT
}

const STICKER = {
    width: 40 * MM_TO_PT,
    height: 30 * MM_TO_PT
}

// ระยะขอบ
const MARGIN = {
    top: 1 * MM_TO_PT,
    bottom: 1.5 * MM_TO_PT,
    left: 1.5 * MM_TO_PT,
    right: 1.5 * MM_TO_PT,
    between: 0.5 * MM_TO_PT
}

// const MARGIN = {
//     top: 1.5 * MM_TO_PT,
//     bottom: 1.5 * MM_TO_PT,
//     left: 2.5 * MM_TO_PT,    // เพิ่มระยะขอบซ้าย
//     right: 2.5 * MM_TO_PT,   // เพิ่มระยะขอบขวา
//     between: 1.5 * MM_TO_PT    // เพิ่มระยะห่างระหว่างสติกเกอร์
// }
// ตำแหน่งของสติกเกอร์แต่ละชิ้น
const POSITIONS = {
    sticker1: {
        x: MARGIN.left,
        y: MARGIN.top
    },
    sticker2: {
        x: MARGIN.left + STICKER.width + MARGIN.between,
        y: MARGIN.top
    }
}

// ฟังก์ชันสำหรับจัดรูปแบบเวลา
const formatTime = (date) => {
    try {
        if (!date) return '-'
        const dateObj = new Date(date)
        if (isNaN(dateObj.getTime())) return '-'

        return dateObj.toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        })
    } catch (error) {
        console.error('Error formatting time:', error)
        return '-'
    }
}

// ฟังก์ชันสำหรับจัดรูปแบบวันที่แบบไทย
const formatThaiDate = (date) => {
    const thaiMonths = [
        'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
        'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ]
    const day = date.getDate()
    const month = thaiMonths[date.getMonth()]
    const year = date.getFullYear() + 543
    return `${day} ${month} ${year}`
}

// ฟังก์ชันสำหรับจัดรูปแบบวันที่แบบย่อ (dd/mm/yyyy)
const formatShortThaiDate = (date) => {
    const day = date.getDate().toString().padStart(2, '0')
    const month = (date.getMonth() + 1).toString().padStart(2, '0')
    const year = (date.getFullYear() + 543).toString()
    return `${day}/${month}/${year}`
}

// ฟังก์ชันสำหรับจัดรูปแบบเวลาแบบย่อ (HH.MM)
const formatShortTime = (date) => {
    try {
        if (!date) return '-'
        const dateObj = new Date(date)
        if (isNaN(dateObj.getTime())) return '-'

        return dateObj.toLocaleTimeString('th-TH', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).replace(':', '.')
    } catch (error) {
        console.error('Error formatting time:', error)
        return '-'
    }
}

function splitByLength(text, len, maxLines = 2) {
    let lines = [];
    for (let i = 0; i < text.length && lines.length < maxLines; i += len) {
        let part = text.substring(i, i + len);
        if (lines.length === maxLines - 1 && i + len < text.length) {
            part = part.substring(0, len - 3) + '...';
        }
        lines.push(part);
    }
    return lines;
}

// ตัดข้อความเป็นบรรทัดโดยวัดความกว้างจริง (แทน PDFKit auto-wrap เพื่อกัน ... ซ้ำเวลามีคำยาวติดกันหลายคำ)
const wrapTextToLines = (doc, text, maxWidth, maxLines) => {
    const rawWords = (text || '').split(' ')
    const lines = []
    let currentLine = ''
    let truncated = false

    const pushLine = (line) => {
        lines.push(line)
        return lines.length >= maxLines
    }

    const breakLongWord = (word) => {
        let chunk = ''
        for (const ch of word) {
            if (doc.widthOfString(chunk + ch) <= maxWidth) {
                chunk += ch
            } else {
                if (pushLine(chunk)) return null
                chunk = ch
            }
        }
        return chunk
    }

    outer:
    for (const word of rawWords) {
        const candidate = currentLine ? `${currentLine} ${word}` : word
        if (doc.widthOfString(candidate) <= maxWidth) {
            currentLine = candidate
            continue
        }

        if (currentLine) {
            if (pushLine(currentLine)) { truncated = true; currentLine = ''; break outer }
            currentLine = ''
        }

        if (doc.widthOfString(word) > maxWidth) {
            const remainder = breakLongWord(word)
            if (remainder === null) { truncated = true; currentLine = ''; break outer }
            currentLine = remainder
        } else {
            currentLine = word
        }
    }

    if (currentLine) {
        if (lines.length >= maxLines) {
            truncated = true
        } else {
            lines.push(currentLine)
        }
    }

    if (lines.length > maxLines) {
        lines.length = maxLines
        truncated = true
    }

    if (truncated && lines.length > 0) {
        const lastIdx = lines.length - 1
        let last = lines[lastIdx]
        while (last.length > 0 && doc.widthOfString(`${last}...`) > maxWidth) {
            last = last.slice(0, -1)
        }
        lines[lastIdx] = `${last}...`
    }

    return lines
}


// ฟังก์ชันสำหรับสร้าง QR Code
const generateQRCode = async (data) => {
    const reportUrl = process.env.REPORT_URL || 'https://semed-checkup-report.azurewebsites.net/register'

    return await QRCode.toBuffer(reportUrl, {
        errorCorrectionLevel: 'M',
        margin: 1,
        scale: 8
    })
}

const getAllCheckupItemsByIds = async (checkupItemIds, checkupItemsData) => {
    try {
        if (!checkupItemIds || !Array.isArray(checkupItemIds) || checkupItemIds.length === 0) {
            return [];
        }

        // ใช้ข้อมูลที่ส่งมาจาก API แทนการ query database
        if (!checkupItemsData || !Array.isArray(checkupItemsData)) {
            return [];
        }

        const filteredCheckupItems = checkupItemsData.filter(item =>
            checkupItemIds.includes(item.id)
        );

        return filteredCheckupItems;
    } catch (error) {
        console.error('Error loading checkup items:', error);
        return [];
    }
};

// ปรับปรุงฟังก์ชันเพื่อตรวจสอบว่ารายการตรวจอยู่ในจุดตรวจพิเศษหรือไม่
const checkSpecialStation = async (checkupItemId, stationsData) => {
    try {
        // ใช้ข้อมูลที่ส่งมาจาก API แทนการ query database
        if (!stationsData || !Array.isArray(stationsData)) {
            return { isSpecial: false, type: '', stationName: '' };
        }

        // หาจุดตรวจที่เกี่ยวข้องกับรายการตรวจนี้
        const relatedStations = stationsData.filter(station => {
            if (!station.checkupItems || !Array.isArray(station.checkupItems)) {
                return false;
            }
            return station.checkupItems.some(item => item.checkupItem.id === checkupItemId);
        });

        // ตรวจสอบจุดตรวจพิเศษ
        const specialStation = relatedStations.find(station => station.isSpecial);

        // ถ้าเป็น pe_form ให้ถือว่าไม่ใช่สติ๊กเกอร์พิเศษ
        if (specialStation?.specialType === 'pe_form') {
            return {
                isSpecial: false,
                type: '',
                stationName: ''
            };
        }

        if (specialStation && specialStation.specialType) {
            return {
                isSpecial: true,
                type: specialStation.specialType,
                stationName: specialStation.name
            };
        }

        return {
            isSpecial: false,
            type: '',
            stationName: ''
        };
    } catch (error) {
        console.error('Error checking special station:', error);
        return { isSpecial: false, type: '', stationName: '' };
    }
};

//  ฟังก์ชันดึงข้อมูลอย่างเดียว
const fetchStickerData = async (employeeIds, checkupItemIds, stationData, apiData) => {

    if (!employeeIds || !Array.isArray(employeeIds) || employeeIds.length === 0) {
        throw new Error('ต้องระบุรายการพนักงาน');
    }

    if (!Array.isArray(checkupItemIds) || checkupItemIds.length === 0) {
        throw new Error('ต้องระบุรายการตรวจ');
    }

    // ใช้ข้อมูลที่ส่งมาจาก API แทนการ query database
    const { employees, checkupItems, stations } = apiData || {};

    if (!employees || !Array.isArray(employees)) {
        throw new Error('ไม่พบข้อมูลพนักงาน');
    }

    if (!checkupItems || !Array.isArray(checkupItems)) {
        throw new Error('ไม่พบข้อมูลรายการตรวจ');
    }

    if (!stations || !Array.isArray(stations)) {
        throw new Error('ไม่พบข้อมูลจุดตรวจ');
    }

    const allCheckupItems = await getAllCheckupItemsByIds(checkupItemIds, checkupItems);

    // กรองพนักงานตาม employeeIds
    const filteredEmployees = employees.filter(emp => employeeIds.includes(emp.id));

    return {
        employees: filteredEmployees,
        allCheckupItems,
        allStations: stations,
        stationData: stationData || {}
    };
};

//  ฟังก์ชันสร้าง PDF อย่างเดียว
const createStickersPDF = async (data, printOptions) => {
    const { employees, allCheckupItems, allStations, stationData } = data;
    const { printMode, includeQRCode, includeNoteSticker = true } = printOptions;

    const doc = new PDFDocument({
        size: [PAPER.width, PAPER.height],
        margin: 0,
        compress: false,
        autoFirstPage: false,
        dpi: 2400
    });

    for (const employee of employees) {
        const specialItems = {};
        const otherItems = [];
        const specialStationNames = {};
        const specialStationIds = {};

        // จัดกลุ่มรายการตรวจ
        for (const checkupItem of allCheckupItems) {
            const { isSpecial, type, stationName } = await checkSpecialStation(checkupItem.id, allStations);

            const station = allStations.find(s => s.name === stationName);
            const stationId = station ? station.id : null;

            if (isSpecial) {
                if (!specialItems[type]) {
                    specialItems[type] = [];
                    specialStationNames[type] = stationName;
                    specialStationIds[type] = stationId;
                }
                specialItems[type].push(checkupItem);
            } else {
                otherItems.push({
                    ...checkupItem,
                    stationId: stationId
                });
            }
        }

        // สร้างรายการสติกเกอร์ที่ต้องพิมพ์
        const stickersToGenerate = [];

        // ตรวจสอบเงื่อนไขการพิมพ์ QR Code
        const shouldIncludeQRCode = printMode === 'manual'
            ? includeQRCode  // ถ้าเป็น manual ใช้ค่าจาก checkbox
            : (employee.hnGroup?.includeQRCode !== false);  // ถ้าเป็น auto ใช้ค่าจาก HNGroup

        if (shouldIncludeQRCode) {
            stickersToGenerate.push({ type: 'qr' });
        }

        // สติกเกอร์พิเศษ
        for (const type of Object.keys(specialItems)) {
            if (specialItems[type].length > 0) {
                stickersToGenerate.push({
                    type: 'special',
                    specialType: type,
                    checkupItems: specialItems[type],
                    stationName: specialStationNames[type],
                    stationId: specialStationIds[type]
                });
            }
        }

        // รายการตรวจอื่นๆ แยกสติกเกอร์
        for (const checkupItem of otherItems) {
            let stationName = '';
            let stationId = checkupItem.stationId || null;

            // เช็คว่า stationData มีข้อมูลจริงหรือไม่
            const hasValidStationData = stationData &&
                typeof stationData === 'object' &&
                Object.keys(stationData).length > 0 &&
                stationData[checkupItem.id];

            if (hasValidStationData) {
                // มี stationData ที่ถูกต้อง
                stationName = stationData[checkupItem.id];
                const station = allStations.find(s => s.name === stationName);
                if (station) {
                    stationId = station.id;
                }
            } else {
                // ไม่มี stationData หรือ stationData ว่าง - ใช้ข้อมูลจาก checkupItem
                if (checkupItem.stations && checkupItem.stations.length > 0) {
                    // sort ตาม priority ก่อน
                    const sortedStations = [...checkupItem.stations].sort((a, b) => {
                        const pa = a.station.priority ?? 0;
                        const pb = b.station.priority ?? 0;
                        return pa - pb;
                    });
                    const firstStation = sortedStations[0].station;
                    stationName = firstStation.name;
                    stationId = firstStation.id;
                } else if (checkupItem.code) {
                    stationName = checkupItem.code;
                } else {
                    stationName = checkupItem.name || 'ไม่ระบุจุดตรวจ';
                }
            }

            if (!stationId || stationId === '*') {
                // console.log(`ข้ามรายการตรวจ ${checkupItem.name} - ไม่มีจุดตรวจที่ถูกต้อง`);
                continue;
            }

            stickersToGenerate.push({
                type: 'station',
                checkupItem,
                stationName,
                stationId
            });
        }

        // สติกเกอร์ Note พิเศษ (ถ้ากลุ่มเปิดใช้งานผ่าน hnGroup.enableNoteSticker และมีข้อความตั้งไว้) — 1 element = 1 ดวง
        if (includeNoteSticker && employee.hnGroup?.enableNoteSticker && Array.isArray(employee.noteStickerTexts)) {
            for (const text of employee.noteStickerTexts) {
                if (text && text.trim()) {
                    stickersToGenerate.push({ type: 'noteSticker', text: text.trim() });
                }
            }
        }


        function getSortPriority(priority) {
            // priority = 0 หรือ null หรือ undefined ให้ถือว่าใหญ่สุด
            return (!priority || priority === 0) ? 9999 : priority;
        }

        stickersToGenerate.sort((a, b) => {
            if (a.type === 'qr') return 1;
            if (b.type === 'qr') return -1;
            if (a.type === 'noteSticker' && b.type !== 'noteSticker') return 1;
            if (b.type === 'noteSticker' && a.type !== 'noteSticker') return -1;
            if (a.type === 'noteSticker' && b.type === 'noteSticker') return 0;

            const stationA = allStations.find(s => s.id === a.stationId);
            const stationB = allStations.find(s => s.id === b.stationId);
            const priorityA = getSortPriority(stationA?.priority);
            const priorityB = getSortPriority(stationB?.priority);

            if (priorityA !== priorityB) {
                return priorityA - priorityB;
            }
            const nameA = stationA?.name || '';
            const nameB = stationB?.name || '';
            return nameA.localeCompare(nameB, 'th');
        });

        // สร้างหน้า PDF
        let stickersPerPage = 2;
        let totalPages = Math.ceil(stickersToGenerate.length / stickersPerPage);

        for (let page = 0; page < totalPages; page++) {
            const firstStickerIndex = page * stickersPerPage;
            const secondStickerIndex = page * stickersPerPage + 1;
            doc.addPage();

            // const firstStickerIndex = page * stickersPerPage;
            if (firstStickerIndex < stickersToGenerate.length) {
                const sticker = stickersToGenerate[firstStickerIndex];

                if (sticker.type === 'qr') {
                    await drawQRSticker(doc, POSITIONS.sticker1.x, POSITIONS.sticker1.y, employee);
                } else if (sticker.type === 'special') {
                    await drawSpecialSticker(
                        doc,
                        POSITIONS.sticker1.x,
                        POSITIONS.sticker1.y,
                        employee,
                        sticker.checkupItems,
                        sticker.stationName,
                        sticker.specialType,
                        sticker.stationId
                    );
                } else if (sticker.type === 'noteSticker') {
                    await drawNoteSticker(doc, POSITIONS.sticker1.x, POSITIONS.sticker1.y, employee, sticker.text);
                } else {
                    await drawStationSticker(
                        doc,
                        POSITIONS.sticker1.x,
                        POSITIONS.sticker1.y,
                        employee,
                        sticker.stationName,
                        sticker.stationId
                    );
                }
            }

            // const secondStickerIndex = page * stickersPerPage + 1;
            if (secondStickerIndex < stickersToGenerate.length) {
                const sticker = stickersToGenerate[secondStickerIndex];

                if (sticker.type === 'qr') {
                    await drawQRSticker(doc, POSITIONS.sticker2.x, POSITIONS.sticker2.y, employee);
                } else if (sticker.type === 'special') {
                    await drawSpecialSticker(
                        doc,
                        POSITIONS.sticker2.x,
                        POSITIONS.sticker2.y,
                        employee,
                        sticker.checkupItems,
                        sticker.stationName,
                        sticker.specialType,
                        sticker.stationId
                    );
                } else if (sticker.type === 'noteSticker') {
                    await drawNoteSticker(doc, POSITIONS.sticker2.x, POSITIONS.sticker2.y, employee, sticker.text);
                } else {
                    await drawStationSticker(
                        doc,
                        POSITIONS.sticker2.x,
                        POSITIONS.sticker2.y,
                        employee,
                        sticker.stationName,
                        sticker.stationId
                    );
                }
            }
        }
    }

    return doc;
};

//  ฟังก์ชันเดิม
const generateCheckupStickers = async (employeeIds, checkupItemIds, includeQRCode, stationData, res, printMode = 'manual', apiData = null, includeNoteSticker = true) => {
    try {
        await validateAssets();

        // ดึงข้อมูล
        const data = await fetchStickerData(employeeIds, checkupItemIds, stationData, apiData);

        // สร้าง PDF
        const doc = await createStickersPDF(data, {
            printMode,
            includeQRCode,
            includeNoteSticker
        });

        // ส่ง response
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename=checkup_stickers.pdf');
        doc.pipe(res);
        doc.end();
    } catch (error) {
        console.error('Error generating checkup stickers:', error);
        res.status(500).json({ message: 'เกิดข้อผิดพลาดในการสร้างสติกเกอร์', error: error.message });
    }
};

//  ฟังก์ชันสำหรับ Buffer (ใช้ในการลงทะเบียน)
const generateCheckupStickersBuffer = async (employeeIds, checkupItemIds, includeQRCode = true, stationData = null, apiData = null, includeNoteSticker = true) => {
    return new Promise(async (resolve, reject) => {
        try {
            await validateAssets();

            // ดึงข้อมูล
            const data = await fetchStickerData(employeeIds, checkupItemIds, stationData, apiData);

            // สร้าง PDF
            const doc = await createStickersPDF(data, {
                printMode: 'auto',
                includeQRCode,
                includeNoteSticker
            });

            const buffers = [];
            doc.on('data', buffers.push.bind(buffers));
            doc.on('end', () => resolve(Buffer.concat(buffers)));
            doc.on('error', reject);

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
};

// ฟังก์ชันสำหรับวาดสติกเกอร์ QR Code
const drawQRSticker = async (doc, x, y, employee) => {

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(8)
        .text(`ลงทะเบียนดูผลตรวจสุขภาพ`, x + 25, y + 50)

    // แสดง CN และ Passcode (ฟังก์ชันนี้ใช้เฉพาะเคสที่มี CN เท่านั้น ไม่มีเคส HN ล้วนๆ)
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text(`CN: ${employee.hn}`, x + STICKER.width - 105, y + 57)
        .text(`Passcode: ${employee.passcode || '-'}`, x + STICKER.width - 105, y + 65)

    // สร้างข้อมูลสำหรับ QR Code
    const qrData = JSON.stringify({
        hn: employee.hn,
        passcode: employee.passcode || ''
    })

    // แสดง QR Code
    const qrBuffer = await generateQRCode(qrData)
    doc.image(qrBuffer, x + STICKER.width / 2 - 25, y + 0, {
        fit: [50, 50]
    })
}

const drawStationSticker = async (doc, x, y, employee, stationName, stationId) => {
    const currentDate = new Date()
    const formattedDate = formatShortThaiDate(currentDate)
    const formattedTime = formatShortTime(currentDate)
    const fullName = `${employee.prefix || ''} ${employee.firstName} ${employee.lastName}`.trim()

    //  HN 
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(11)
        .text(`${employee.hn}`, x + 5, y - 1)

    // ชื่อ station
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10);

    // แบ่งข้อความตามบรรทัดใหม่หรือเครื่องหมาย |
    const lines = stationName.split(/[\n|]/);

    // บรรทัดแรก
    doc.text(lines[0].trim(), x + 47, y + 0, {
        width: STICKER.width - 55,
        lineBreak: true,
        ellipsis: true,
        align: 'right'
    });

    // บรรทัดที่สอง (ถ้ามี)
    if (lines.length > 1) {
        doc.text(lines[1].trim(), x + 47, y + 8, {
            width: STICKER.width - 55,
            lineBreak: true,
            ellipsis: true,
            align: 'right'
        });
    }

    // ชื่อ-นามสกุล
    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text(`${fullName}`, x + 5, y + 9)

    try {
        // สร้างบาร์โค้ดที่มีทั้ง HN และรหัสจุดตรวจ
        const barcodeData = `${employee.hn}.${stationId || ''}`;

        // สร้างบาร์โค้ดโดยไม่มีข้อความใต้บาร์โค้ด
        const barcodeOptions = {
            bcid: 'code128',       // รูปแบบบาร์โค้ด
            text: barcodeData,     // ข้อมูลที่จะแสดง
            scale: 2,              // ลดขนาดลงเพื่อให้พอดีกับพื้นที่
            height: 6,            // เพิ่มความสูง
            includetext: false,    // ไม่แสดงตัวเลขใต้บาร์โค้ด
            textalign: 'center',   // จัดตำแหน่งข้อความกึ่งกลาง
        };
        const barcodeBuffer = await bwipjs.toBuffer(barcodeOptions);

        // บาร์โค้ด
        const barcodeMargin = 10;
        doc.image(barcodeBuffer, x + barcodeMargin, y + 24, {
            fit: [STICKER.width - barcodeMargin * 2, 35],
        });

        // แสดงข้อความใต้บาร์โค้ดแยกต่างหาก
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(9)
            .text(barcodeData, x + 5, y + 36, {
                width: STICKER.width - 10,
                align: 'center',
                lineBreak: false

            });


    } catch (error) {
        console.error('Error displaying barcode:', error);
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(10)
            .text(`บาร์โค้ด: ${employee.hn}`, x + 5, y + 45, {
                width: STICKER.width - 10,
                align: 'center'
            });
    }

    // แสดงชื่อบริษัท
    const companyInfo = employee.company ? `${employee.company}` : '';
    if (companyInfo) {
        const maxLength = 40;
        let companyText = companyInfo.length > maxLength ? companyInfo.substring(0, maxLength - 3) + '..' : companyInfo;
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(companyText, x + 5, y + 45, {
                width: STICKER.width - 15,
                align: 'left',
                lineBreak: false,
                ellipsis: false,
                continued: false
            });
    }

    // แสดงชื่อแผนก
    const departmentInfo = employee.department ? `${employee.department}` : '';
    if (departmentInfo) {
        const maxLength = 40;
        let departmentText = departmentInfo.length > maxLength ? departmentInfo.substring(0, maxLength - 3) + '..' : departmentInfo;
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(departmentText, x + 5, y + 54, {
                width: STICKER.width - 15,
                align: 'left',
                lineBreak: false,
                ellipsis: false,
                continued: false
            });
    }

    // แสดงรหัสพนักงาน (ถ้ามี)
    if (employee.employeeCode) {
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(`${employee.employeeCode}`, x + 75, y + 54);
    }

    // แสดงวันที่และเวลาแบบย่อ
    doc.font(fontPaths.thSarabunNew)
        .fontSize(8)
        .text(`${formattedDate}  ${formattedTime} น.`, x + 5, y + 67);

    if (employee.stickerNote && employee.stickerNote.trim()) {
        let stickerNoteText = employee.stickerNote.trim();
        const lines = splitByLength(stickerNoteText, 20, 2); // 16 ตัวอักษร/บรรทัด, 2 บรรทัด
        lines.forEach((line, idx) => {
            doc.font(fontPaths.thSarabunNewBold)
                .fontSize(7)
                .text(line, x + 55, y + 62 + idx * 7, {
                    width: 80,
                    align: 'left',
                    lineBreak: false,
                    ellipsis: false,
                    continued: false
                });
        });
    }
}

// drawNoteSticker — สติกเกอร์ Note พิเศษ (ข้อความอิสระ ไม่ใช่ข้อมูลตรวจ) แต่ละดวงมีข้อความของตัวเอง
const drawNoteSticker = async (doc, x, y, employee, text) => {
    const fullName = `${employee.prefix || ''} ${employee.firstName} ${employee.lastName}`.trim()
    const currentDate = new Date()
    const formattedDate = formatShortThaiDate(currentDate)
    const formattedTime = formatShortTime(currentDate)

    doc.font(fontPaths.thSarabunNewBold).fontSize(11).text(`${employee.hn}`, x + 5, y - 1)

    doc.font(fontPaths.thSarabunNew).fontSize(9).text(fullName, x + 5, y + 9, { width: STICKER.width - 10, align: 'left' })

    doc.font(fontPaths.thSarabunNew).fontSize(11)
    const noteLines = wrapTextToLines(doc, text, STICKER.width - 10, 5)
    noteLines.forEach((line, idx) => {
        doc.text(line, x + 5, y + 18 + idx * 9.4, { lineBreak: false })
    })

    doc.font(fontPaths.thSarabunNew).fontSize(8).text(`${formattedDate}  ${formattedTime} น.`, x + 5, y + 67)
}

// drawSpecialSticker
const drawSpecialSticker = async (doc, x, y, employee, checkupItems, stationName, specialType, stationId) => {
    const currentDate = new Date()
    const formattedDate = formatShortThaiDate(currentDate)
    const formattedTime = formatShortTime(currentDate)
    const fullName = `${employee.prefix || ''} ${employee.firstName} ${employee.lastName}`.trim()

    //  HN 
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(11)
        .text(`${employee.hn}`, x + 5, y - 1)

    // ชื่อ station
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10);

    // แบ่งข้อความตามบรรทัดใหม่หรือเครื่องหมาย |
    const lines = stationName.split(/[\n|]/);

    // บรรทัดแรก
    doc.text(lines[0].trim(), x + 47, y + 0, {  // ลดระยะห่างจากซ้ายจาก 65 เป็น 45
        width: STICKER.width - 55,              // เพิ่มความกว้างโดยลดการหักลบจาก 70 เป็น 50
        lineBreak: true,
        ellipsis: true,
        align: 'right'
    });

    // บรรทัดที่สอง (ถ้ามี)
    if (lines.length > 1) {
        doc.text(lines[1].trim(), x + 47, y + 8, {  // ลดระยะห่างจากซ้ายเช่นกัน
            width: STICKER.width - 55,              // เพิ่มความกว้างเช่นกัน
            lineBreak: true,
            ellipsis: true,
            align: 'right'
        });
    }

    const checkupCodes = Array.isArray(checkupItems)
        ? checkupItems
            .map(item => item.code || '')
            .filter(Boolean)
            .join(', ')
        : '';

    // ชื่อ-นามสกุล
    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text(`${fullName}`, x + 5, y + 9)

    try {
        // สร้างบาร์โค้ดที่มีทั้ง HN และรหัสจุดตรวจ
        const barcodeData = `${employee.hn}.${stationId || ''}`;

        const barcodeOptions = {
            bcid: 'code128',       // รูปแบบบาร์โค้ด
            text: barcodeData,     // ข้อมูลที่จะแสดง
            scale: 2,              // ลดขนาดลงเพื่อให้พอดีกับพื้นที่
            height: 6,            // เพิ่มความสูง
            includetext: false,    // ไม่แสดงตัวเลขใต้บาร์โค้ด
            textalign: 'center',   // จัดตำแหน่งข้อความกึ่งกลาง
        };

        const barcodeBuffer = await bwipjs.toBuffer(barcodeOptions);

        // บาร์โค้ด
        const barcodeMargin = 10;
        doc.image(barcodeBuffer, x + barcodeMargin, y + 24, {
            fit: [STICKER.width - barcodeMargin * 2, 35],
        });

        // ข้อความใต้บาร์โค้ดแยกต่างหาก
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(9)
            .text(barcodeData, x + 5, y + 36, {
                width: STICKER.width - 10,
                align: 'center',
                lineBreak: false

            });

    } catch (error) {
        console.error('Error displaying barcode:', error);
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(10)
            .text(`บาร์โค้ด: ${employee.hn}`, x + 5, y + 45, {
                width: STICKER.width - 10,
                align: 'center'
            });
    }

    // แสดงชื่อบริษัท
    const companyInfo = employee.company ? `${employee.company}` : '';
    if (companyInfo) {
        const maxLength = 40;
        let companyText = companyInfo.length > maxLength ? companyInfo.substring(0, maxLength - 3) + '..' : companyInfo;
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(companyText, x + 5, y + 45, {
                width: STICKER.width - 15,
                align: 'left',
                lineBreak: false,
                ellipsis: false,
                continued: false
            });
    }

    // แสดงชื่อแผนก
    const departmentInfo = employee.department ? `${employee.department}` : '';
    if (departmentInfo) {
        const maxLength = 40;
        let departmentText = departmentInfo.length > maxLength ? departmentInfo.substring(0, maxLength - 3) + '..' : departmentInfo;
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(departmentText, x + 5, y + 54, {
                width: STICKER.width - 15,
                align: 'left',
                lineBreak: false,
                ellipsis: false,
                continued: false
            });
    }

    // แสดงรหัสพนักงาน (ถ้ามี)
    if (employee.employeeCode) {
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(7)
            .text(`${employee.employeeCode}`, x + 75, y + 54);
    }

    // แสดงวันที่และเวลาแบบย่อ
    doc.font(fontPaths.thSarabunNew)
        .fontSize(8)
        .text(`${formattedDate}  ${formattedTime} น.`, x + 5, y + 67);

    if (employee.stickerNote && employee.stickerNote.trim()) {
        let stickerNoteText = employee.stickerNote.trim();
        const lines = splitByLength(stickerNoteText, 20, 2); // 16 ตัวอักษร/บรรทัด, 2 บรรทัด
        lines.forEach((line, idx) => {
            doc.font(fontPaths.thSarabunNewBold)
                .fontSize(7)
                .text(line, x + 55, y + 62 + idx * 7, {
                    width: 80,
                    align: 'left',
                    lineBreak: false,
                    ellipsis: false,
                    continued: false
                });
        });
    }
}

export {
    generateCheckupStickers,
    generateCheckupStickersBuffer
};