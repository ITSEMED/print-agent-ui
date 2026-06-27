import PDFDocument from 'pdfkit'
import { fontPaths, imagePaths } from '../config/pdf.config.js'
import bwipjs from 'bwip-js'
import fs from 'fs'


//  leading zero
const padTo2Digits = (num) => {
    return num.toString().padStart(2, '0');
};

const convertToBuddhistYear = (dateReg) => {
    if (!dateReg) return null;
    // ถ้าเป็น Date object ให้ใช้ getFullYear()
    if (dateReg instanceof Date) {
        return dateReg.getFullYear() + 543;
    }
    // ถ้าเป็น Int (ปี พ.ศ.) อยู่แล้ว ให้ใช้ตรงๆ
    if (typeof dateReg === 'number') {
        return dateReg;
    }
    // ถ้าเป็น string ให้แปลงเป็น number ก่อน
    const christianYear = parseInt(dateReg.toString().slice(-4));
    return christianYear + 543;
};

const getChristianYear = (dateReg) => {
    if (!dateReg) return null;
    // ถ้าเป็น Date object ให้ใช้ getFullYear()
    if (dateReg instanceof Date) {
        return dateReg.getFullYear();
    }
    // ถ้าเป็น Int (ปี พ.ศ.) อยู่แล้ว ให้ลบ 543 เพื่อแปลงเป็น ค.ศ.
    if (typeof dateReg === 'number') {
        return dateReg - 543;
    }
    // ถ้าเป็น string ให้แปลงเป็น number ก่อน
    const christianYear = parseInt(dateReg.toString().slice(-4));
    return christianYear;
};

const formatBirthDate = (birthDate) => {
    if (!birthDate) return '';
    const date = new Date(birthDate);
    const day = padTo2Digits(date.getDate());
    const month = padTo2Digits(date.getMonth() + 1);
    const year = date.getFullYear() + 543; // แปลงเป็น พ.ศ.
    return `${day}/${month}/${year}`;
};

const formatBirthDateThai = (dateString) => {
    if (!dateString) return '';

    const thaiMonths = [
        'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
        'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
    ];

    const date = new Date(dateString);
    const day = date.getDate();
    const month = thaiMonths[date.getMonth()];
    const year = date.getFullYear() + 543; // แปลงเป็น พ.ศ.

    return `${day} ${month} ${year}`;
};


const fetchPEFormData = async (hn, apiData) => {
    try {
        if (!hn) {
            throw new Error('กรุณาระบุ HN');
        }

        // ใช้ข้อมูลที่ส่งมาจาก API แทนการ query database
        if (!apiData) {
            throw new Error('ไม่พบข้อมูลจาก API');
        }

        const { patient, peStation: peStationData, peFormStationId: peFormStationIdData, oldHealthRecord: oldHealthRecordData, newHealthRecord: newHealthRecordData, registeredViaCard: registeredViaCardData } = apiData;

        if (!patient) {
            throw new Error(`ไม่พบข้อมูลผู้ป่วย HN: ${hn}`);
        }

        if (!peStationData) {
            throw new Error('ไม่พบจุดตรวจ PE Form');
        }

        // คำนวณอายุ
        const calculateAge = (birthDate) => {
            if (!birthDate) return '';
            const birth = new Date(birthDate);
            const today = new Date();
            let age = today.getFullYear() - birth.getFullYear();
            const monthDiff = today.getMonth() - birth.getMonth();
            if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
                age--;
            }
            return age.toString();
        };

        // หา patientCN
        let patientCN = patient.hn; // fallback to HN
        if (patient.cnGroupMemberships && patient.cnGroupMemberships.length > 0) {
            patientCN = patient.cnGroupMemberships[0]?.cn || patient.hn;
        }

        // หา peNote
        const peNote = patient.cnGroupMemberships?.[0]?.cnGroup?.peNote || '';

        return {
            patient,
            peStation: peStationData,
            peFormStationId: peFormStationIdData,
            oldHealthRecord: oldHealthRecordData,
            newHealthRecord: newHealthRecordData,
            registeredViaCard: registeredViaCardData || false,
            peNote,
            patientCN,
            age: calculateAge(patient.birth_date)
        };
    } catch (error) {
        console.error(`Error fetching PE Form data for HN: ${hn}`, error);
        throw error;
    }
};

const createPEFormPDF = async (data, blankMode = false) => {
    const { patient, peStation, oldHealthRecord, newHealthRecord, peFormStationId, registeredViaCard, peNote, patientCN, age } = data;

    const margin = {
        top: 10,
        right: 10,
        bottom: 5,
        left: 10
    };

    // สร้าง PDF document ขนาด A5 แนวนอน
    const doc = new PDFDocument({
        size: 'A5',
        layout: 'landscape',
        margin: {
            top: margin.top,
            right: margin.right,
            bottom: margin.bottom,
            left: margin.left
        },
    });

    // วาดกรอบแสดง margin
    // doc.rect(margin.left, margin.top,
    //     doc.page.width - margin.left - margin.right,
    //     doc.page.height - margin.top - margin.bottom)
    //     .stroke();

    // // วาดเส้นแบ่งเพื่อแสดงพื้นที่ margin (optional)
    // doc.dash(1, { space: 1 }) // ทำให้เส้นเป็นประ
    //     .strokeColor('#999999');

    // // เส้นแนวนอนบน
    // doc.moveTo(0, margin.top).lineTo(doc.page.width, margin.top).stroke();
    // // เส้นแนวนอนล่าง
    // doc.moveTo(0, doc.page.height - margin.bottom).lineTo(doc.page.width, doc.page.height - margin.bottom).stroke();
    // // เส้นแนวตั้งซ้าย
    // doc.moveTo(margin.left, 0).lineTo(margin.left, doc.page.height).stroke();
    // // เส้นแนวตั้งขวา
    // doc.moveTo(doc.page.width - margin.right, 0).lineTo(doc.page.width - margin.right, doc.page.height).stroke();

    // รีเซ็ตการตั้งค่าเส้น
    doc.undash()
        .strokeColor('#000000');

    if (!blankMode) {
        // สร้าง Barcode
        const barcodeBuffer = await new Promise((resolve, reject) => {
            bwipjs.toBuffer({
                bcid: 'code128',
                text: `${patientCN}.${peFormStationId}`,
                scale: 1,
                height: 6,
                width: 1,
                includetext: false,
                backgroundcolor: 'FFFFFF',
                barcolor: '000000',
                padding: 0,
                dpi: 300,
            }, (err, png) => {
                if (err) reject(err);
                else resolve(png);
            });
        });

        // วาง Barcode
        try {
            doc.image(barcodeBuffer, 45, 10, {
                width: 120,
                align: 'left',
            });
        } catch (error) {
            console.warn('Could not load barcode image:', error);
        }

        // เขียนตัวเลขแยกต่างหาก
        const barcodeText = `${patientCN}.${peFormStationId}`;
        try {
            doc.font(fontPaths.thSarabunNewBold)
                .fontSize(14)
                .text(barcodeText, 45, 30, {
                    width: 120,
                    align: 'center'
                });
        } catch (error) {
            doc.fontSize(14)
                .text(barcodeText, 45, 30, {
                    width: 120,
                    align: 'center'
                });
        }
    }

    // หัวกระดาษ
    doc.font(fontPaths.thSarabunNew)
        .fontSize(12)
        .text('*** สตรีมีครรภ์ หรือสงสัย ควรงดเอ็กซเรย์ - โปรดแจ้งเจ้าหน้าที่ให้ทราบ ***',
            margin.left,  // เริ่มจาก margin ซ้าย
            margin.top,   // เริ่มจาก margin บน
            {
                width: doc.page.width - margin.left - margin.right,  // ความกว้างทั้งหมดที่ใช้งานได้
                align: 'center'
            }
        );

    // โลโก้โรงพยาบาล
    try {
        if (imagePaths.semedLogo) {
            doc.image(imagePaths.semedLogo, 430, 10, { width: 80 });
        }
        if (imagePaths.SGSISO) {
            doc.image(imagePaths.SGSISO, 520, 10, { width: 60 });
        }
    } catch (error) {
        console.warn('Could not load logo images:', error);
    }

    // หัวข้อหลัก
    try {
        doc.font(fontPaths.thSarabunNewBold)
            .fontSize(14)
            .text('ข้อมูลส่วนตัวและประวัติสุขภาพ', margin.left, 30, {
                width: doc.page.width - margin.left - margin.right,
                align: 'center'
            })
            .fontSize(14)
            .text('(Personal Information and Health history)', margin.left, 45, {
                width: doc.page.width - margin.left - margin.right,
                align: 'center'
            });
    } catch (error) {
        doc.fontSize(14)
            .text('ข้อมูลส่วนตัวและประวัติสุขภาพ', margin.left, 30, {
                width: doc.page.width - margin.left - margin.right,
                align: 'center'
            })
            .text('(Personal Information and Health history)', margin.left, 45, {
                width: doc.page.width - margin.left - margin.right,
                align: 'center'
            });
    }

    // สร้างวันที่และเวลาปัจจุบัน
    const currentDate = new Date();
    const formattedDate = `${padTo2Digits(currentDate.getDate())}/${padTo2Digits(currentDate.getMonth() + 1)}/${currentDate.getFullYear() + 543}`;
    const formattedTime = `${padTo2Digits(currentDate.getHours())}:${padTo2Digits(currentDate.getMinutes())}`;
    const dateTimeString = `${formattedDate} ${formattedTime}`;

    // แสดงวันที่และเวลา
    try {
        doc.font(fontPaths.thSarabunNew)
            .fontSize(12)
            .text('ตรวจสุขภาพวันที่ (Checkup Date)', margin.left, 45)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(12)
            .text(blankMode ? '' : dateTimeString, margin.left + 118, 45);
    } catch (error) {
        doc.fontSize(12)
            .text('ตรวจสุขภาพวันที่ (Checkup Date)', margin.left, 45)
            .fontSize(12)
            .text(blankMode ? '' : dateTimeString, margin.left + 118, 45);
    }

    // ข้อมูลพื้นฐาน
    try {
        doc.font(fontPaths.thSarabunNew)
            .fontSize(12);
        doc.text('ชื่อ (Name)', margin.left, 65)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.prefix || ''} ${oldHealthRecord?.patient?.first_name || ''} ${oldHealthRecord?.patient?.last_name || ''}`, 60, 64)
            .font(fontPaths.thSarabunNew)
            .fontSize(12)
            .text('เพศ (Sex)', 20, 65, { align: 'center' })
            .font(fontPaths.thSarabunNewBold)
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.gender || ''}`, 330, 64)
            .fontSize(12)
            .font(fontPaths.thSarabunNew)
            .text('หมู่เลือด (Blood Group)', 400, 65)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(13)
            .text(`${oldHealthRecord?.bloodGroup || ''}`, 490, 64)
            .font(fontPaths.thSarabunNew)
            .fontSize(12)
            .text('ฝ่าย / แผนก (Department)', margin.left, 80)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.department || ''}`, 110, 79);
    } catch (error) {
        // Fallback to default font
        doc.fontSize(12)
            .text('ชื่อ (Name)', margin.left, 65)
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.prefix || ''} ${oldHealthRecord?.patient?.first_name || ''} ${oldHealthRecord?.patient?.last_name || ''}`, 60, 64)
            .fontSize(12)
            .text('เพศ (Sex)', 20, 65, { align: 'center' })
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.gender || ''}`, 330, 64)
            .fontSize(12)
            .text('หมู่เลือด (Blood Group)', 400, 65)
            .fontSize(13)
            .text(`${oldHealthRecord?.bloodGroup || ''}`, 490, 64)
            .fontSize(12)
            .text('ฝ่าย / แผนก (Department)', margin.left, 80)
            .fontSize(13)
            .text(`${oldHealthRecord?.patient?.department || ''}`, 110, 79);
    }

    // กรอบใหญ่
    doc.lineWidth(1.5)  // เพิ่มความหนาของเส้น (ค่าปกติคือ 1)
        .rect(
            margin.left,                                    // x: เริ่มจาก margin ซ้าย
            95,                                           // y: ระยะจากบน
            doc.page.width - margin.left - margin.right,   // width: ความกว้างทั้งหมดที่ใช้งานได้
            305                                         // height: ความสูง
        ).stroke();


    doc.lineWidth(1.5)  // เส้นแบ่งกลางครึ่งซ้ายขวา
        .moveTo(370, 95)
        .lineTo(370, 400)
        .stroke();
    // รีเซ็ตความหนาเส้นกลับเป็นค่าปกติ
    doc.lineWidth(1);

    // ในกรอบ
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(14)
        .text('ข้อมูลทั่วไป (General Information)     รอบเอว.....................นิ้ว', 85, 100)

    doc.moveTo(10, 118).lineTo(370, 118).stroke();

    // ข้อมูลส่วนล่าง
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('รายการ (List of check up)', 70, 118)

    doc.moveTo(190, 118).lineTo(190, 320).stroke(); // เส้นแบ่งกลางแนวตั้ง

    // ปีเก่า
    const buddhistYear = oldHealthRecord?.DateReg ? convertToBuddhistYear(oldHealthRecord.DateReg) : null;
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ปี ' + (buddhistYear || '.......................'), 225, 118);


    // ปีใหม่
    const newBuddhistYear = newHealthRecord?.DateReg ? convertToBuddhistYear(newHealthRecord.DateReg) : null;
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ปี ' + (newBuddhistYear || '.......................'), 315, 118);
 

    doc.moveTo(280, 118).lineTo(280, 320).stroke(); // เส้นแบ่งกลางปี

    doc.moveTo(10, 130).lineTo(370, 130).stroke(); //เส้นแบ่งหัวข้อรายการ

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ส่วนสูง (Height)', 15, 131)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.height || ''}`, 225, 131)
        .text('ซ.ม.', 265, 131)
        .text(` ${newHealthRecord?.height || ''}`, 305, 131)
        .text('ซ.ม.', 355, 131)
    doc.moveTo(10, 143).lineTo(370, 143).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('น้ำหนัก (Weight)', 15, 144)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.weight || ''}`, 225, 144)
        .text('กก.', 265, 144)
        .text(` ${newHealthRecord?.weight || ''}`, 305, 144)
        .text('กก.', 355, 144);

    doc.moveTo(10, 156).lineTo(370, 156).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ความดันโลหิต (Blood Pressure)', 15, 157)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.bpSys || ''} / ${oldHealthRecord?.bpDia || ''}`, 215, 157)
        .text('มม.ปรอท', 252, 157);
    doc.font(fontPaths.thSarabunNew)
        .text(` ${newHealthRecord?.bpSys || ''} / ${newHealthRecord?.bpDia || ''}`, 305, 157)
        .text('มม.ปรอท', 340, 157);

    doc.moveTo(10, 169).lineTo(370, 169).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ชีพจร (Pulse)', 15, 170)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.pulseRate || ''}`, 225, 170)
        .text('ครั้ง/นาที', 250, 170)
        .text(` ${newHealthRecord?.pulseRate || ''}`, 305, 170)
        .text('ครั้ง/นาที', 340, 170);

    doc.moveTo(10, 182).lineTo(370, 182).stroke(); //เส้นแบ่งบรรทัด

    const truncateByWidth = (doc, text, maxWidth, font, fontSize) => {
        if (!text) return '';
        doc.font(font).fontSize(fontSize);
        let truncated = text;
        while (doc.widthOfString(truncated + '...') > maxWidth && truncated.length > 0) {
            truncated = truncated.slice(0, -1);
        }
        return truncated.length < text.length ? truncated + '' : truncated;
    };

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('โรคประจำตัว (Congenital Disease)', 15, 183)
        .font(fontPaths.thSarabunNew)
        .text(
            ` ${truncateByWidth(doc, oldHealthRecord?.congenitalDisease || '', 80, fontPaths.thSarabunNew, 10)}`,
            195, 183
        )
        .text(
            ` ${truncateByWidth(doc, newHealthRecord?.congenitalDisease || '', 80, fontPaths.thSarabunNew, 10)}`,
            285, 183
        )

    doc.moveTo(10, 195).lineTo(370, 195).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ประวัติการใช้ยาประจำ / ในระยะนี้ (Drug utilization)', 15, 196)
        .font(fontPaths.thSarabunNew)
        .text(
            ` ${truncateByWidth(doc, oldHealthRecord?.drugUsage || '', 80, fontPaths.thSarabunNew, 10)}`,
            195, 196
        )
        .text(
            ` ${truncateByWidth(doc, newHealthRecord?.drugUsage || '', 80, fontPaths.thSarabunNew, 10)}`,
            285, 196
        )
    doc.moveTo(10, 208).lineTo(370, 208).stroke(); //เส้นแบ่งบรรทัด

    const drawCheckbox = (x, y, isChecked = false) => {
        doc.rect(x, y, 10, 10).stroke(); // วาดกรอบสี่เหลี่ยม
        if (isChecked) {
            // วาดเครื่องหมายถูก
            doc.moveTo(x + 2, y + 5)
                .lineTo(x + 4, y + 7)
                .lineTo(x + 8, y + 3)
                .stroke();
        }
    };

    // รวบรวมชื่อรายการตรวจ (ใช้ nameEn ถ้ามี ไม่เช่นนั้นใช้ name)
    const checkupNames = newHealthRecord?.patient?.patientExaminationItems?.map((item) => item.medicalItem.nameEn || item.medicalItem.name) || [];

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ประวัติการฉีดวัคซีนไวรัสตับอักเสบบี ( ครบ 3 เข็ม )', 15, 209);

    // ถ้าไม่มี HbsAb ให้ขีดฆ่าข้อความ
    const hasHbsAb = checkupNames.some(name => name.toLowerCase().includes('hbsab'));
    if (!hasHbsAb && !blankMode) {
        const strikeText = 'ประวัติการฉีดวัคซีนไวรัสตับอักเสบบี ( ครบ 3 เข็ม )';
        const textWidth = doc.widthOfString(strikeText, { font: fontPaths.thSarabunNewBold, size: 10 });
        // วาดเส้นขีดฆ่าตรงกลางข้อความ
        doc.lineWidth(2)
            .moveTo(280, 217).lineTo(370, 217).stroke()
            .lineWidth(1); // รีเซ็ตความหนาเส้นกลับเป็นปกติ
    }
    doc.fontSize(8)
        .text('( History of hepatitis B vaccine ) * ถามเมื่อมีตรวจ HBsAg , HBsAb *', 15, 219)
        .fontSize(10)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.hepatitisBVaccine || ''}`, 210, 213)

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    drawCheckbox(295, 213, newHealthRecord?.hepatitisBVaccine === 'เคย');
    doc.text('เคย', 310, 213);
    drawCheckbox(330, 213, newHealthRecord?.hepatitisBVaccine === 'ไม่เคย');
    doc.text('ไม่เคย', 345, 213);

    doc.moveTo(10, 230).lineTo(370, 230).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('การดื่มสุรา (Alcohol drinking)', 15, 232)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.alcohol || ''}`, 210, 232)

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    drawCheckbox(295, 232, newHealthRecord?.alcohol === 'ดื่ม');
    doc.text('ดื่ม', 310, 232);
    drawCheckbox(330, 232, newHealthRecord?.alcohol === 'ไม่ดื่ม');
    doc.text('ไม่ดื่ม', 345, 232);

    doc.moveTo(10, 245).lineTo(370, 245).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('การสูบบุหรี่ (Smoking)', 15, 247)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.smoking || ''}`, 210, 247)

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    drawCheckbox(295, 247, newHealthRecord?.smoking === 'สูบ');
    doc.text('สูบ', 310, 247);
    drawCheckbox(330, 247, newHealthRecord?.smoking === 'ไม่สูบ');
    doc.text('ไม่สูบ', 345, 247);

    doc.moveTo(10, 260).lineTo(370, 260).stroke(); //เส้นแบ่งบรรทัด    

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('งดอาหาร/เครื่องดื่มก่อนตรวจ (no food 8-12 hr.)', 15, 262)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.fasting || ''}`, 210, 262)

    // เงื่อนไขที่ 2: ถ้าไม่มี Sugar, Cholesterol, Triglyceride, HDL, LDL ให้ขีดฆ่าข้อความ
    const fastingKeywords = ['sugar', 'cholesterol', 'triglyceride', 'hdl', 'ldl'];
    const hasFastingRelated = checkupNames.some(name =>
        fastingKeywords.some(keyword => name.toLowerCase().includes(keyword))
    );
    if (!hasFastingRelated && !blankMode) {
        doc.lineWidth(2)
            .moveTo(280, 267).lineTo(370, 267).stroke()
            .lineWidth(1);
    }

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    drawCheckbox(285, 262, newHealthRecord?.fasting === 'งด');
    doc.text('งด (8-12 hr.)', 298, 262);
    drawCheckbox(335, 262, newHealthRecord?.fasting === 'ไม่งด');
    doc.text('ไม่งด', 348, 262);
    doc.moveTo(10, 275).lineTo(370, 275).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ป่วย / อาการผิดปกติในระยะนี้ (Present Illness)', 15, 277)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.presentIllness || ''}`, 210, 277)
        .text(` ${newHealthRecord?.presentIllness || ''}`, 315, 277);

    doc.moveTo(10, 290).lineTo(370, 290).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ตั้งครรภ์ (Pregnant)', 15, 292)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.pregnant || ''}`, 210, 292)

    // เงื่อนไข: ถ้าเป็นเพศชาย ให้ขีดฆ่าข้อความ 'ตั้งครรภ์ (Pregnant)'
    const isMale = patient?.gender === 'ชาย';
    if (isMale) {
        const strikeText = 'ตั้งครรภ์ (Pregnant)';
        const textWidth = doc.widthOfString(strikeText, { font: fontPaths.thSarabunNewBold, size: 10 });
        doc.lineWidth(2)
            .moveTo(280, 298).lineTo(370, 298).stroke()
            .lineWidth(1); // รีเซ็ตความหนาเส้นกลับเป็นปกติ
    }

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    // drawCheckbox(285, 292, newHealthRecord?.pregnant === 'ตั้งครรภ์');
    // doc.text('ตั้งครรภ์', 298, 292);
    // drawCheckbox(325, 292, newHealthRecord?.pregnant === 'ไม่ตั้งครรภ์');
    // doc.text('ไม่ตั้งครรภ์', 338, 292);

    doc.moveTo(10, 305).lineTo(370, 305).stroke(); //เส้นแบ่งบรรทัด

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('การสัมผัสสารเคมีจากการทำงาน (Chemical contact)', 15, 307)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.chemicalContact || ''}`, 210, 307)

    const chemicalSuffixes = ['in blood', 'in serum', 'in urine'];
    const chemicalItems = checkupNames.filter(name =>
        chemicalSuffixes.some(suffix => name.toLowerCase().endsWith(suffix))
    );
    const onlyMethUrine = chemicalItems.length === 1 &&
        chemicalItems[0].toLowerCase() === 'methamphetamine in urine';
    if ((chemicalItems.length === 0 || onlyMethUrine) && !blankMode) {
        doc.lineWidth(2)
            .moveTo(280, 313).lineTo(370, 313).stroke()
            .lineWidth(1);
    }

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
    drawCheckbox(285, 307, newHealthRecord?.chemicalContact === 'สัมผัส');
    doc.text('สัมผัส', 300, 307);
    drawCheckbox(325, 307, newHealthRecord?.chemicalContact === 'ไม่สัมผัส');
    doc.text('ไม่สัมผัส', 338, 307);

    doc.moveTo(10, 320).lineTo(370, 320).stroke(); //เส้นแบ่งบรรทัด

    try {
        doc.font(fontPaths.thSarabunNew)
            .fontSize(10)
            .text('ว/ด/ป เกิด (Birth Date)', 15, 321)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(12)
            .text(formatBirthDateThai(oldHealthRecord?.patient?.birth_date) || '', 90, 319)
            .font(fontPaths.thSarabunNew)
            .fontSize(10)
            .text('อายุ (Old)', 50, 331)
            .font(fontPaths.thSarabunNewBold)
            .fontSize(12)
            .text(` ${age || ''}`, 85, 329)
            .font(fontPaths.thSarabunNew)
            .fontSize(10)
            .text('ปี', 105, 331);
    } catch (error) {
        doc.fontSize(10)
            .text('ว/ด/ป เกิด (Birth Date)', 15, 321)
            .fontSize(12)
            .text(formatBirthDateThai(oldHealthRecord?.patient?.birth_date) || '', 90, 319)
            .fontSize(10)
            .text('อายุ (Old)', 50, 331)
            .fontSize(12)
            .text(` ${age || ''}`, 85, 329)
            .fontSize(10)
            .text('ปี', 105, 331);
    }

    // แสดงข้อความลงทะเบียนผ่านบัตรประชาชน
    if (registeredViaCard) {
        try {
            doc.font(fontPaths.thSarabunNewBold)
                .fontSize(7)
                .text('(ลงทะเบียนผ่านบัตรประชาชน)', 165, 323);
        } catch (error) {
            doc.fontSize(7)
                .text('(ลงทะเบียนผ่านบัตรประชาชน)', 165, 323);
        }
    }

    try {
        doc.font(fontPaths.thSarabunNew)
            .fontSize(10)
            .text(peNote || '', 230, 321, { width: 135, height: 30, lineBreak: true });
    } catch (error) {
        doc.fontSize(10)
            .text(peNote || '', 230, 321, { width: 135, height: 30, lineBreak: true });
    }

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text('...................................................................', 45, 357)
        .text('ผู้รับการตรวจสุขภาพ (Recipient of check)', 45, 369)

    doc.font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text('...................................................................', 220, 357)
        .text('ผู้บันทึก (Recorder)', 255, 369)

    if (fs.existsSync(imagePaths.qrPolicy)) {
        doc.image(imagePaths.qrPolicy, 175, 338, { width: 30, height: 30 });
        doc.font(fontPaths.thSarabunNew).fontSize(6)
            .text('นโยบายความเป็นส่วนตัว', 170, 367, { width: 40, align: 'center' })
            .text('(Privacy Notice)', 170, 373, { width: 40, align: 'center' });
    }

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(7)
        .text('** ข้าพเจ้ายินยอมให้โรงพยาบาลตรวจสุขภาพตามที่หน่วยงานกำหนดและยินยอมให้ เก็บ บันทึก ใช้ เปิดเผยข้อมูลส่วนบุคคล ข้อมูลสุขภาพ', 60, 383)
        .text('เพื่อการตรวจวิเคราะห์และรายงานผล ตามกฎหมาย และ นโยบาย PDPA **', 120, 391)

    // ฝั่งขวา
    doc.font(fontPaths.thSarabunNew)
        .fontSize(8)
        .text('วัดความดันและชีพจรซ้ำ (กรณีความดันเกิน 140/90 มม.ปรอท หรือ ชีพจรเกิน 100 ครั้ง/นาที)', 375, 97)
        .fontSize(10)
        .font(fontPaths.thSarabunNewBold)
        .text('1.) BP ................................ / ................................ P ................................', 375, 107)
        .text('2.) BP ................................ / ................................ P ................................', 375, 121)

    doc.moveTo(370, 135).lineTo(585, 135).stroke();

    const christianYear = oldHealthRecord?.DateReg ? getChristianYear(oldHealthRecord.DateReg) : null;
    const oldBuddhistYear = oldHealthRecord?.DateReg ? convertToBuddhistYear(oldHealthRecord.DateReg) : null;
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(13)
        .text('ประวัติสุขภาพ ปี ' + (oldBuddhistYear || '           ') + ' ( health history ' + (christianYear || '         ') + ' ) ', 382, 137);

    doc.moveTo(370, 155).lineTo(585, 155).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('รายการประวัติสุขภาพ ', 390, 156)
        .text('ผลการตรวจ ', 510, 156);
    doc.moveTo(370, 169).lineTo(585, 169).stroke();


    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ความสมบูรณ์ของเม็ดเลือด (CBC)', 375, 170)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.cbc || ''}`, 510, 170);

    doc.moveTo(370, 182).lineTo(585, 182).stroke();
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ปัสสาวะแบบสมบูรณ์ (UA)', 375, 183)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.ua || ''}`, 510, 183);

    doc.moveTo(370, 195).lineTo(585, 195).stroke();
    doc.moveTo(470, 155).lineTo(470, 195).stroke(); // เส้นแบ่งกลาง แนวตั้ง

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('การทำงานของตับ', 375, 196)
        .text('(Liver Function)', 375, 206)
    doc.moveTo(430, 195).lineTo(430, 220).stroke() //เส้นขั้นของขั้น
        .text('SGOT', 450, 195)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.sgot || ''}`, 445, 207)
        .text('U/L', 470, 207)
        .font(fontPaths.thSarabunNewBold)
    doc.moveTo(483, 195).lineTo(483, 220).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .text('SGPT', 502, 195)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.sgpt || ''} `, 498, 207)
        .text('U/L', 522, 207)
        .font(fontPaths.thSarabunNewBold)
    doc.moveTo(535, 195).lineTo(535, 220).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .text('ALP', 553, 195)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.alp || ''}`, 547, 207)
        .text(' U/L', 570, 207)

    doc.moveTo(430, 207).lineTo(585, 207).stroke(); // เส้นกลางแนวนอน
    doc.moveTo(370, 220).lineTo(585, 220).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('การทำงานของไต', 375, 221)
        .fontSize(9)
        .text('(Kidney Function)', 375, 231)
        .fontSize(10)
        .text('BUN', 463, 220)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.bun || ''}`, 458, 232)
        .text('mg/dl', 486, 232)
    doc.moveTo(506, 220).lineTo(506, 245).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .font(fontPaths.thSarabunNewBold)
        .text('Creatinine', 532, 220)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.creatinine || ''}`, 535, 232)
        .text('mg/dl', 565, 232)

    doc.moveTo(370, 245).lineTo(585, 245).stroke();
    doc.moveTo(430, 220).lineTo(430, 245).stroke(); //เส้นขั้นของขั้น
    doc.moveTo(430, 232).lineTo(585, 232).stroke(); // เส้นกลาง แนวนอน

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ระดับไขมันในเลือด', 375, 246)
        .text('(Lipid in Blood)', 375, 255)
    doc.moveTo(430, 245).lineTo(430, 270).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .fontSize(9)
        .text('Cholesterol', 433, 245)
        .font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text(` ${oldHealthRecord?.cholesterol || ''}`, 432, 257)
        .fontSize(7)
        .text('mg/dl', 454, 259)
        .fontSize(10)
    doc.moveTo(468, 245).lineTo(468, 270).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .font(fontPaths.thSarabunNewBold)
        .fontSize(9)
        .text('Triglyceride ', 470, 245)
        .font(fontPaths.thSarabunNew)
        .fontSize(10)
        .text(` ${oldHealthRecord?.triglyceride || ''}`, 471, 257)
        .fontSize(7)
        .text('mg/dl', 492, 259)
    doc.moveTo(506, 245).lineTo(506, 270).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .fontSize(10)
        .font(fontPaths.thSarabunNewBold)
        .text('HDL', 520, 245)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.hdl || ''}`, 510, 257)
        .fontSize(7)
        .text('mg/dl', 532, 259)
    doc.moveTo(546, 245).lineTo(546, 270).stroke() // เส้นแบ่งกลาง แนวตั้ง
        .fontSize(10)
        .font(fontPaths.thSarabunNewBold)
        .text('LDL', 559, 245)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.ldl || ''}`, 549, 257)
        .fontSize(7)
        .text('mg/dl', 571, 259)
    doc.moveTo(430, 257).lineTo(585, 257).stroke(); // เส้นกลาง แนวนอน
    doc.moveTo(430, 270).lineTo(585, 270).stroke(); // เส้นกลาง แนวนอน
    doc.moveTo(370, 270).lineTo(585, 270).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ระดับน้ำตาลในเลือด (FBS)', 375, 272)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.fbs || ''}`, 500, 272)
        .text('mg/dl', 564, 272);

    doc.moveTo(370, 285).lineTo(585, 285).stroke(); // เส้นแบ่งบรรทัด
    doc.moveTo(468, 270).lineTo(468, 345).stroke(); // เส้นแบ่งกลาง แนวตั้ง


    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('เชื้อไวรัสตับอักเสบบี (HBs Ag)', 375, 287)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.hepatitisBVirus || ''}`, 500, 287)
    doc.moveTo(370, 300).lineTo(585, 300).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('ภูมิคุ้มกันตับอักเสบบี (Anti HBs)', 375, 302)
        .font(fontPaths.thSarabunNew)
        .text(` ${oldHealthRecord?.hepatitisBAb || ''}`, 500, 302)
    doc.moveTo(370, 315).lineTo(585, 315).stroke();


    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('เอ็กซ์เรย์ทรวงอก (X-ray)', 375, 317)
        .font(fontPaths.thSarabunNew)
        .text(truncateByWidth(doc, oldHealthRecord?.xray || '', 115, fontPaths.thSarabunNew, 10), 470, 317)

    doc.moveTo(370, 330).lineTo(585, 330).stroke();

    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(10)
        .text('คลื่นไฟฟ้าหัวใจ (EKG)', 375, 332)
        .font(fontPaths.thSarabunNew)
        .text(truncateByWidth(doc, oldHealthRecord?.ekg || '', 115, fontPaths.thSarabunNew, 10), 470, 332)

    doc.moveTo(370, 345).lineTo(585, 345).stroke();


    // แสดงรายการตรวจ
    const newBuddhistYearForList = newHealthRecord?.DateReg ? convertToBuddhistYear(newHealthRecord.DateReg) : null;
    const newChristianYearForList = newHealthRecord?.DateReg ? getChristianYear(newHealthRecord.DateReg) : null;
    doc.font(fontPaths.thSarabunNewBold)
        .fontSize(6)
        .text('รายการตรวจสุขภาพ ปี ' + (newBuddhistYearForList || '.......................') +
            '   ( List of checkup ' + (newChristianYearForList || '.......................') + ' )', 375, 347);

    const truncateText = (text, maxWidth, doc, fontSize) => {
        doc.fontSize(fontSize);
        if (doc.widthOfString(text) <= maxWidth) {
            return text;
        }

        let result = '';
        const words = text.split(', ');

        for (let word of words) {
            const testText = result ? `${result}, ${word}` : word;
            if (doc.widthOfString(`${testText}, ...`) <= maxWidth) {
                result = testText;
            } else {
                return `${result}, ...`;
            }
        }

        return result;
    };

    // แสดงรายการตรวจในรูปแบบ comma-separated พร้อมตัดข้อความ
    doc.font(fontPaths.thSarabunNew)
        .fontSize(6);

    const maxWidth = 190; // ความกว้างสูงสุด
    const maxHeight = 25; // ความสูงสูงสุด (ประมาณ 2-3 บรรทัด)

    // ถ้าข้อความจะสูงเกิน maxHeight ให้ตัดด้วย ...
    const textHeight = doc.heightOfString(checkupNames.join(', '), { width: maxWidth });
    const finalText = textHeight > maxHeight ?
        truncateText(checkupNames.join(', '), maxWidth, doc, 6) :
        checkupNames.join(', ');

    doc.text(finalText, 375, 355, {
        width: maxWidth,
        lineBreak: true,
        align: 'left'
    });

    doc.font(fontPaths.thSarabunNew)
        .fontSize(8)
        .text('วันที่ประกาศใช้ 30/3/2569', 25, 401)
        .text('Page 1/2', 290, 401)
        .text('FM-RE-12/4', 550, 401)

    return doc;

};

const generatePEForm = async (hn, res, apiData = null) => {
    try {
        // ดึงข้อมูล
        const data = await fetchPEFormData(hn, apiData);

        // สร้าง PDF
        const doc = await createPEFormPDF(data);

        // ส่ง response
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename=pe-form-${hn}.pdf`);
        doc.pipe(res);
        doc.end();
    } catch (error) {
        console.error('Error generating PE Form:', error);
        if (!res.headersSent) {
            res.status(500).json({ message: error.message });
        }
    }
};


const generatePEFormBuffer = async (hn, registeredViaCard = false, patientCNGroupId = null, apiData = null) => {
    return new Promise(async (resolve, reject) => {
        try {
            // ถ้ามี apiData ให้ใช้ apiData (รูปแบบ on-premise)
            // ถ้าไม่มี apiData ให้ return null (Print Agent ต้องมี apiData)
            if (!apiData) {
                throw new Error('ไม่พบข้อมูล apiData สำหรับสร้าง PE Form');
            }

            // ดึงข้อมูล
            const data = await fetchPEFormData(hn, apiData);

            // ตรวจสอบว่ามี PE Form checkup หรือไม่
            // ถ้ามี peStation แสดงว่าต้องสร้าง PE Form
            const hasEmployeePECheckup = !!data.peStation;

            // ถ้าไม่มี ไม่ต้องสร้าง PDF ให้ return null
            if (!hasEmployeePECheckup) {
                return resolve(null);
            }

            // ถ้ามี สร้าง PDF
            const doc = await createPEFormPDF(data);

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


const generateBlankPEFormBuffer = () => {
    return new Promise(async (resolve, reject) => {
        try {
            const blankData = {
                patient: { hn: '', age: '', gender: '', birth_date: null, cnGroupMemberships: [] },
                peStation: {},
                peFormStationId: null,
                oldHealthRecord: null,
                newHealthRecord: null,
                registeredViaCard: false,
                peNote: '',
                patientCN: '',
                age: ''
            };
            const doc = await createPEFormPDF(blankData, true);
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

export {
    fetchPEFormData,
    generatePEForm,
    generatePEFormBuffer,
    generateBlankPEFormBuffer
};

