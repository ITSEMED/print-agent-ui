import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fontPaths = {
    thSarabunNew: path.join(__dirname, '../assets/fonts/THSarabunNew.ttf'),
    thSarabunNewBold: path.join(__dirname, '../assets/fonts/THSarabunNew-Bold.ttf'),
    thAngsanaNew: path.join(__dirname, '../assets/fonts/AngsanaNew.ttf'),
    thAngsanaNewBold: path.join(__dirname, '../assets/fonts/AngsanaNew-Bold.ttf'),

};

const imagePaths = {
    semedLogo: path.join(__dirname, '../assets/images/logo.png'),
    SGSISO: path.join(__dirname, '../assets/images/SGSISO.jpg'),
    qrPolicy: path.join(__dirname, '../assets/images/qr-policy.png')
};

export const validateAssets = () => {
    const missingAssets = [];

    // ตรวจสอบ fonts
    if (!fs.existsSync(fontPaths.thSarabunNew)) {
        missingAssets.push('THSarabunNew.ttf');
    }
    if (!fs.existsSync(fontPaths.thSarabunNewBold)) {
        missingAssets.push('THSarabunNew-Bold.ttf');
    }

    // ตรวจสอบ images
    if (!fs.existsSync(imagePaths.semedLogo)) {
        missingAssets.push('semed-logo.png');
    }
    if (!fs.existsSync(imagePaths.SGSISO)) {
        missingAssets.push('SGSISO.jpg');
    }

    return {
        isValid: missingAssets.length === 0,
        missingAssets
    };
};

export { fontPaths, imagePaths }; 