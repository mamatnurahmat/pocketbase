#!/usr/bin/env python3
"""
Render poster QRIS HD (1131x1600 px, A4 portrait) dengan watermark Prestige 2
Sawangan dan emblem monogram di tengah QR Code.

Dipanggil oleh scripts/upgrade-all-qris.mjs atau langsung via CLI.
"""

import argparse
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1131, 1600
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(SCRIPT_DIR, "qris-assets")


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates_bold = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/HelveticaNeue.ttc",
        "/Library/Fonts/Arial Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    candidates_reg = [
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/HelveticaNeue.ttc",
        "/Library/Fonts/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for path in (candidates_bold if bold else candidates_reg):
        if os.path.exists(path):
            try:
                if path.endswith(".ttc"):
                    return ImageFont.truetype(path, size=size, index=1 if bold else 0)
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def draw_subtle_grid(base: Image.Image) -> None:
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    step = 62
    stroke = (232, 236, 240, 115)
    inner = (238, 241, 244, 95)

    for y in range(380, H, step):
        for x in range(12, W, step):
            # Hanya tampilkan di area kanan-tengah dan bawah seperti template QRIS
            if y < 900 and x < 760 and not (y > 600 and x < 240):
                continue
            d.rectangle([x, y, x + 46, y + 46], outline=stroke, width=2)
            d.rectangle([x + 11, y + 11, x + 35, y + 35], outline=inner, width=2)

    base.alpha_composite(overlay)


def draw_watermark(base: Image.Image, logo_p2: Image.Image) -> None:
    wm = logo_p2.copy().convert("RGBA")
    wm_w = 270
    wm_h = int(wm.height * (wm_w / wm.width))
    wm = wm.resize((wm_w, wm_h), Image.Resampling.LANCZOS)

    # Kurangi opacity menjadi ~7.5% agar halus di latar belakang
    r, g, b, a = wm.split()
    a = a.point(lambda v: int(v * 0.085))
    wm = Image.merge("RGBA", (r, g, b, a))
    wm = wm.rotate(22, resample=Image.Resampling.BICUBIC, expand=True)

    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    step_x, step_y = 335, 310
    row = 0
    for y in range(130, H + 120, step_y):
        offset_x = -80 if row % 2 == 0 else 85
        for x in range(offset_x, W + 120, step_x):
            overlay.alpha_composite(wm, (x, y))
        row += 1

    base.alpha_composite(overlay)


def draw_centered_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    y: int,
    font: ImageFont.FreeTypeFont,
    fill: tuple,
) -> None:
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    draw.text(((W - tw) // 2, y), text, font=font, fill=fill)


def render_poster(
    qr_png_path: str,
    out_path: str,
    merchant: str,
    nmid: str,
    terminal: str,
    issuer: str,
    version: str,
    footer_label: str,
    amount: str = "",
) -> None:
    base = Image.new("RGBA", (W, H), (255, 255, 255, 255))

    logo_qris = Image.open(os.path.join(ASSETS_DIR, "logo-qris.png")).convert("RGBA")
    logo_p2 = Image.open(os.path.join(ASSETS_DIR, "logo-prestige2.png")).convert("RGBA")
    emblem_p = Image.open(os.path.join(ASSETS_DIR, "emblem-p.png")).convert("RGBA")

    # 1. Background grid & watermark halus
    draw_subtle_grid(base)
    draw_watermark(base, logo_p2)

    draw = ImageDraw.Draw(base)

    # 2. Top bar hijau tua + aksen emas
    draw.rectangle([0, 0, W, 13], fill=(22, 92, 34, 255))
    draw.rectangle([0, 13, W, 19], fill=(198, 152, 42, 255))

    # 3. Header logos (kiri QRIS, kanan Prestige 2)
    qris_w = 435
    qris_h = int(logo_qris.height * (qris_w / logo_qris.width))
    qris_resized = logo_qris.resize((qris_w, qris_h), Image.Resampling.LANCZOS)
    base.alpha_composite(qris_resized, (62, 84))

    p2_w = 252
    p2_h = int(logo_p2.height * (p2_w / logo_p2.width))
    p2_resized = logo_p2.resize((p2_w, p2_h), Image.Resampling.LANCZOS)
    base.alpha_composite(p2_resized, (W - p2_w - 72, 64))

    # 4. Identitas Merchant (auto-fit font bila nama panjang)
    merchant_text = merchant.strip()
    merchant_size = 50
    f_merchant = load_font(merchant_size, bold=True)
    while merchant_size > 30:
        bbox = draw.textbbox((0, 0), merchant_text, font=f_merchant)
        if (bbox[2] - bbox[0]) <= W - 120:
            break
        merchant_size -= 2
        f_merchant = load_font(merchant_size, bold=True)

    f_nmid = load_font(31, bold=True)
    f_term = load_font(27, bold=False)

    draw_centered_text(draw, merchant_text, 268, f_merchant, (15, 23, 42, 255))
    if nmid:
        draw_centered_text(draw, f"NMID : {nmid}", 332, f_nmid, (30, 41, 59, 255))
    if terminal:
        draw_centered_text(draw, terminal, 376, f_term, (100, 116, 139, 255))

    # 5. Aksen segitiga merah QRIS (kiri tengah & kanan bawah)
    red = (204, 29, 37, 255)
    dark_red = (158, 18, 25, 255)
    draw.polygon([(0, 502), (195, 722), (0, 945)], fill=red)
    draw.polygon([(W, 1255), (W, H), (755, H)], fill=red)
    draw.polygon([(W, 1255), (W, 1280), (775, H), (755, H)], fill=dark_red)

    # 6. Card putih QR Code dengan soft drop shadow
    card_size = 730
    card_x = (W - card_size) // 2
    card_y = 430
    shadow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow_layer)
    sd.rounded_rectangle(
        [card_x + 4, card_y + 10, card_x + card_size + 4, card_y + card_size + 10],
        radius=26,
        fill=(15, 23, 42, 34),
    )
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=16))
    base.alpha_composite(shadow_layer)

    card_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card_layer)
    cd.rounded_rectangle(
        [card_x, card_y, card_x + card_size, card_y + card_size],
        radius=26,
        fill=(255, 255, 255, 255),
        outline=(226, 232, 240, 255),
        width=2,
    )
    base.alpha_composite(card_layer)

    # 7. QR Code (crisp nearest-neighbor) + Emblem P di tengah
    qr_im = Image.open(qr_png_path).convert("RGBA")
    qr_target = 594
    qr_im = qr_im.resize((qr_target, qr_target), Image.Resampling.NEAREST)
    qr_x = card_x + (card_size - qr_target) // 2
    qr_y = card_y + (card_size - qr_target) // 2
    base.alpha_composite(qr_im, (qr_x, qr_y))

    # Emblem badge di tengah QR (proporsi ~18% lebar QR — aman untuk ECC Level H 30%)
    badge_size = 114
    bx = qr_x + (qr_target - badge_size) // 2
    by = qr_y + (qr_target - badge_size) // 2
    badge_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge_layer)
    bd.rounded_rectangle(
        [bx, by, bx + badge_size, by + badge_size],
        radius=18,
        fill=(255, 255, 255, 255),
        outline=(226, 232, 240, 255),
        width=2,
    )
    base.alpha_composite(badge_layer)

    emb_h = 84
    emb_w = int(emblem_p.width * (emb_h / emblem_p.height))
    emb_resized = emblem_p.resize((emb_w, emb_h), Image.Resampling.LANCZOS)
    base.alpha_composite(
        emb_resized,
        (bx + (badge_size - emb_w) // 2, by + (badge_size - emb_h) // 2),
    )

    # 8. Badge Nominal (otomatis dari Tag 54 payload QRIS bila tersedia)
    draw = ImageDraw.Draw(base)
    amount_text = amount.strip()
    if amount_text:
        pill_label = f"Nominal : {amount_text}"
        f_amt = load_font(30, bold=True)
        bbox = draw.textbbox((0, 0), pill_label, font=f_amt)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        pad_x = 34
        pill_w = tw + pad_x * 2
        pill_h = 56
        px0 = (W - pill_w) // 2
        py0 = 1182
        pill_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill_layer)
        pd.rounded_rectangle(
            [px0, py0, px0 + pill_w, py0 + pill_h],
            radius=28,
            fill=(238, 247, 240, 245),
            outline=(22, 92, 34, 220),
            width=2,
        )
        base.alpha_composite(pill_layer)
        draw = ImageDraw.Draw(base)
        draw.text(
            (px0 + (pill_w - tw) // 2, py0 + (pill_h - th) // 2 - bbox[1]),
            pill_label,
            font=f_amt,
            fill=(20, 83, 45, 255),
        )
        footer_y_shift = 48
    else:
        footer_y_shift = 0

    # 9. Footer tengah (SATU QRIS UNTUK SEMUA)
    f_satu = load_font(36, bold=True)
    f_cek = load_font(25, bold=False)
    f_aspi = load_font(26, bold=True)

    draw_centered_text(draw, "SATU QRIS UNTUK SEMUA", 1212 + footer_y_shift, f_satu, (15, 23, 42, 255))
    draw_centered_text(draw, "Cek Aplikasi Penyelenggara", 1265 + footer_y_shift, f_cek, (51, 65, 85, 255))
    draw_centered_text(draw, "di : www.aspi-qris.id", 1300 + footer_y_shift, f_aspi, (15, 23, 42, 255))

    # 10. Footer kiri bawah & kanan bawah
    f_meta = load_font(21, bold=False)
    f_meta_green = load_font(21, bold=False)
    draw.text((76, 1438), f"Dicetak oleh: {issuer}", font=f_meta, fill=(51, 65, 85, 255))
    draw.text((76, 1468), f"Versi Cetak: {version}", font=f_meta, fill=(51, 65, 85, 255))
    draw.text((76, 1498), footer_label, font=f_meta_green, fill=(22, 92, 34, 255))

    f_scan_b = load_font(22, bold=True)
    f_scan_r = load_font(21, bold=False)
    draw.text((898, 1498), "Scan & Bayar", font=f_scan_b, fill=(255, 255, 255, 255))
    draw.text((898, 1526), "dengan QRIS", font=f_scan_r, fill=(255, 255, 255, 255))

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    base.convert("RGB").save(out_path, format="PNG", optimize=True, compress_level=9)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--qr-png", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--merchant", required=True)
    ap.add_argument("--nmid", default="")
    ap.add_argument("--terminal", default="A01")
    ap.add_argument("--issuer", default="93600200")
    ap.add_argument("--version", default="1.1.2026.10.20 (HD)")
    ap.add_argument("--footer-label", required=True)
    ap.add_argument("--amount", default="")
    args = ap.parse_args()

    render_poster(
        qr_png_path=args.qr_png,
        out_path=args.out,
        merchant=args.merchant,
        nmid=args.nmid,
        terminal=args.terminal,
        issuer=args.issuer,
        version=args.version,
        footer_label=args.footer_label,
        amount=args.amount,
    )


if __name__ == "__main__":
    main()
