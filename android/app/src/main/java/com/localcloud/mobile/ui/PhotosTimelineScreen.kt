package com.localcloud.mobile.ui

import android.net.Uri
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudQueue
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import kotlin.math.abs
import kotlin.math.sqrt

data class DevicePhoto(
    val id: Long,
    val uri: Uri,
    val displayName: String,
    val dateGroup: String,
    val folder: String,
    val takenAtMs: Long = 0L
)

data class MemoryHighlight(
    val id: String,
    val title: String,
    val subtitle: String,
    val coverUri: Uri
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PhotosTimelineScreen(
    photos: List<DevicePhoto>,
    memories: List<MemoryHighlight>,
    selectedIds: Set<Long>,
    syncInProgress: Boolean,
    currentSyncPhotoId: Long,
    syncedPhotoIds: Set<Long>,
    columns: Int,
    onColumnsChange: (Int) -> Unit,
    onToggleSelect: (Long) -> Unit,
    onOpenPhoto: (DevicePhoto) -> Unit,
    onOpenMemory: (MemoryHighlight) -> Unit
) {
    val grouped = remember(photos) { photos.groupBy { it.dateGroup } }
    val liveColumns by rememberUpdatedState(columns)
    val liveOnColumnsChange by rememberUpdatedState(onColumnsChange)
    var pinchZoom by remember { mutableFloatStateOf(1f) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                // Смена плотности сетки щипком: развёл два пальца — ячейки крупнее,
                // свёл — колонок больше. Пока пальцы на экране, сетка не прокручивается.
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val pressed = event.changes.filter { it.pressed }
                        if (pressed.isEmpty()) break
                        if (pressed.size < 2) continue
                        var lastSpan = pointerSpan(pressed)
                        do {
                            val next = awaitPointerEvent(PointerEventPass.Initial)
                            val now = next.changes.filter { it.pressed }
                            if (now.size < 2) break
                            val span = pointerSpan(now)
                            if (lastSpan > 0.001f && span > 0.001f) {
                                val ratio = span / lastSpan
                                if (abs(1f - ratio) > 0.004f) {
                                    pinchZoom *= ratio
                                    if (pinchZoom >= 1.3f) {
                                        if (liveColumns > 2) liveOnColumnsChange(liveColumns - 1)
                                        pinchZoom = 1f
                                    } else if (pinchZoom <= 0.75f) {
                                        if (liveColumns < 6) liveOnColumnsChange(liveColumns + 1)
                                        pinchZoom = 1f
                                    }
                                }
                                lastSpan = span
                            }
                            next.changes.forEach { it.consume() }
                        } while (next.changes.any { it.pressed })
                        pinchZoom = 1f
                        break
                    }
                }
            }
    ) {
        LazyVerticalGrid(
            columns = GridCells.Fixed(columns.coerceIn(2, 6)),
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 120.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            if (memories.isNotEmpty()) {
                item(span = { GridItemSpan(columns) }) {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(memories, key = { it.id }) { memory ->
                            Box(
                                modifier = Modifier
                                    .width(132.dp)
                                    .height(180.dp)
                                    .clip(RoundedCornerShape(18.dp))
                                    .combinedClickable(onClick = { onOpenMemory(memory) })
                            ) {
                                AsyncImage(
                                    model = memory.coverUri,
                                    contentDescription = memory.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                listOf(Color.Transparent, Color.Black.copy(alpha = 0.72f))
                                            )
                                        )
                                )
                                Column(
                                    modifier = Modifier
                                        .align(Alignment.BottomStart)
                                        .padding(12.dp)
                                ) {
                                    Text(
                                        text = memory.title,
                                        color = Color.White,
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 2
                                    )
                                    Text(
                                        text = memory.subtitle,
                                        color = Color.White.copy(alpha = 0.8f),
                                        style = MaterialTheme.typography.labelSmall
                                    )
                                }
                            }
                        }
                    }
                }
            }

            grouped.forEach { (dateLabel, itemsInDay) ->
                item(span = { GridItemSpan(columns) }) {
                    Text(
                        text = dateLabel,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)
                    )
                }
                items(itemsInDay, key = { it.id }) { photo ->
                    val isSelected = selectedIds.contains(photo.id)
                    val scale by animateFloatAsState(
                        targetValue = if (isSelected) 0.88f else 1f,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "photoScale"
                    )
                    Box(
                        modifier = Modifier
                            .aspectRatio(1f)
                            .graphicsLayer {
                                scaleX = scale
                                scaleY = scale
                            }
                            .clip(RoundedCornerShape(if (isSelected) 12.dp else 0.dp))
                            .combinedClickable(
                                onClick = {
                                    if (selectedIds.isNotEmpty()) onToggleSelect(photo.id)
                                    else onOpenPhoto(photo)
                                },
                                onLongClick = { onToggleSelect(photo.id) }
                            )
                    ) {
                        AsyncImage(
                            model = photo.uri,
                            contentDescription = photo.displayName,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                        val synced = photo.id in syncedPhotoIds
                        if (synced) {
                            Icon(
                                imageVector = Icons.Rounded.CloudDone,
                                contentDescription = "Сохранено на ПК",
                                tint = Color.White,
                                modifier = Modifier.align(Alignment.BottomEnd).padding(6.dp).size(18.dp)
                            )
                        } else if (syncInProgress && photo.id == currentSyncPhotoId) {
                            val transition = rememberInfiniteTransition(label = "photoSyncRotation-${photo.id}")
                            val rotation by transition.animateFloat(
                                initialValue = 0f,
                                targetValue = 360f,
                                animationSpec = infiniteRepeatable(tween(900, easing = LinearEasing)),
                                label = "photoSyncRotation"
                            )
                            Box(Modifier.align(Alignment.BottomEnd).padding(5.dp).size(24.dp), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(
                                    modifier = Modifier.fillMaxSize(),
                                    strokeWidth = 2.dp,
                                    color = Color.White,
                                    trackColor = Color.White.copy(alpha = 0.35f)
                                )
                                Icon(
                                    imageVector = Icons.Rounded.Refresh,
                                    contentDescription = "Синхронизация",
                                    tint = Color.White,
                                    modifier = Modifier.size(13.dp).graphicsLayer { rotationZ = rotation }
                                )
                            }
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.CloudQueue,
                                contentDescription = "Ожидает синхронизации",
                                tint = Color.White,
                                modifier = Modifier.align(Alignment.BottomEnd).padding(6.dp).size(18.dp)
                            )
                        }
                        AnimatedVisibility(
                            visible = isSelected,
                            enter = fadeIn(),
                            exit = fadeOut(),
                            modifier = Modifier
                                .align(Alignment.TopStart)
                                .padding(6.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.CheckCircle,
                                contentDescription = "Выбрано",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier
                                    .size(22.dp)
                                    .background(Color.White, CircleShape)
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun pointerSpan(changes: List<PointerInputChange>): Float {
    if (changes.size < 2) return 0f
    val dx = changes[0].position.x - changes[1].position.x
    val dy = changes[0].position.y - changes[1].position.y
    return sqrt(dx * dx + dy * dy)
}