package com.localcloud.mobile.ui

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

// Палитра в духе Google Фото: нейтральные белые (светлая) и графитовые
// (тёмная) поверхности, фирменный синий Google вместо фиолетового
// Material по умолчанию. Ошибочные цвета остаются красными.
val googleLightColors = lightColorScheme(
    primary = Color(0xFF1A73E8),          // Google Blue 600
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFD3E3FD), // Google Blue 100
    onPrimaryContainer = Color(0xFF041E49),
    inversePrimary = Color(0xFFA8C7FA),
    secondary = Color(0xFF5F6368),        // Google Gray 700
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFD3E3FD),
    onSecondaryContainer = Color(0xFF041E49),
    tertiary = Color(0xFF5F6368),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFF1F3F4),
    onTertiaryContainer = Color(0xFF202124),
    background = Color(0xFFFFFFFF),
    onBackground = Color(0xFF202124),     // Google's near-black
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF202124),
    surfaceVariant = Color(0xFFF1F3F4),   // Google Gray 100
    onSurfaceVariant = Color(0xFF5F6368),
    surfaceDim = Color(0xFFE8EAED),
    surfaceBright = Color(0xFFFFFFFF),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF8F9FA),
    surfaceContainer = Color(0xFFF1F3F4),
    surfaceContainerHigh = Color(0xFFE8EAED),
    surfaceContainerHighest = Color(0xFFDADCE0),
    inverseSurface = Color(0xFF303134),
    inverseOnSurface = Color(0xFFF1F3F4),
    outline = Color(0xFFBDC1C6),
    outlineVariant = Color(0xFFDADCE0),
)

val googleDarkColors = darkColorScheme(
    primary = Color(0xFF8AB4F8),          // Google Blue 200 (dark accent)
    onPrimary = Color(0xFF062E6F),
    primaryContainer = Color(0xFF174EA6),
    onPrimaryContainer = Color(0xFFD3E3FD),
    inversePrimary = Color(0xFF1A73E8),
    secondary = Color(0xFF9AA0A6),        // Google Gray 500
    onSecondary = Color(0xFF202124),
    secondaryContainer = Color(0xFF0842A0),
    onSecondaryContainer = Color(0xFFD3E3FD),
    tertiary = Color(0xFF9AA0A6),
    onTertiary = Color(0xFF202124),
    tertiaryContainer = Color(0xFF3C4043),
    onTertiaryContainer = Color(0xFFE8EAED),
    background = Color(0xFF121212),       // почти чёрный, как в тёмном Google Фото
    onBackground = Color(0xFFE8EAED),
    surface = Color(0xFF1E1E1E),
    onSurface = Color(0xFFE8EAED),
    surfaceVariant = Color(0xFF3C4043),
    onSurfaceVariant = Color(0xFFBDC1C6),
    surfaceDim = Color(0xFF121212),
    surfaceBright = Color(0xFF2D2E31),
    surfaceContainerLowest = Color(0xFF141414),
    surfaceContainerLow = Color(0xFF1A1A1A),
    surfaceContainer = Color(0xFF1F1F1F),
    surfaceContainerHigh = Color(0xFF242424),
    surfaceContainerHighest = Color(0xFF2A2A2A),
    inverseSurface = Color(0xFFE8EAED),
    inverseOnSurface = Color(0xFF1E1E1E),
    outline = Color(0xFF5F6368),
    outlineVariant = Color(0xFF3C4043),
)
