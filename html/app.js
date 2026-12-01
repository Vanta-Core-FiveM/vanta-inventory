// vanta-inventory page, in plain JavaScript (no Vue or other frameworks).
//
// The Lua client sends `open`, `close`, `update`, `toggleHotbar`, `itemBox` and `requiredItem` messages;
// the page posts CloseInventory, UseItem, SetInventoryData, GiveItem, DropItem, AttemptPurchase,
// PlayDropFail, GetWeaponData and RemoveAttachment, with the same bodies as the old Vue page.
//
// How it works: all page state lives in `S`, a small reactive store. Changing anything in it schedules a
// redraw straight after the current event; the redraw rebuilds each part of the page from the state and
// only replaces the parts whose content actually changed.

// Opened in a normal browser (not FiveM): feed sample data so the page can be checked without the game.
const IS_PREVIEW = typeof window.GetParentResourceName === "undefined";

// ── Scale: the page is laid out for 1920x1080 and zoomed to the real screen height ──
const uiRoot = document.getElementById("root");
let uiZoom = 1;
function fit() {
    uiZoom = window.innerHeight / 1080;
    uiRoot.style.zoom = uiZoom;
    uiRoot.style.setProperty("--zoom", uiZoom);
}
window.addEventListener("resize", fit);
fit();

// Screen (event) coordinates -> coordinates inside the zoomed layer
const toLocal = (px) => px / uiZoom;

// ── NUI callbacks ──
// Resolves to { data }: the callback's JSON reply, or its raw text if it isn't JSON.
async function nuiPost(callback, body = {}) {
    if (IS_PREVIEW) return { data: previewReply(callback, body) };
    const response = await fetch(`https://${GetParentResourceName()}/${callback}`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${callback} failed with status ${response.status}`);
    const text = await response.text();
    try {
        return { data: JSON.parse(text) };
    } catch (e) {
        return { data: text };
    }
}

// ── Reactive store ─────────────────────────────────────────────────────────────────────────────
// Plain objects and arrays in the state are wrapped in Proxies (one per object, cached), so reading an
// item twice gives the same object and `===` comparisons keep working. Writes store the raw value.
const RAW = Symbol("raw");
const proxyCache = new WeakMap();
let renderQueued = false;

function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    queueMicrotask(() => {
        renderQueued = false;
        render();
    });
}

function isPlain(value) {
    return value !== null && typeof value === "object" && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);
}

function reactive(target) {
    if (!isPlain(target) || target[RAW]) return target;
    let proxy = proxyCache.get(target);
    if (proxy) return proxy;
    proxy = new Proxy(target, {
        get(t, key, receiver) {
            if (key === RAW) return t;
            const value = Reflect.get(t, key, receiver);
            return isPlain(value) ? reactive(value) : value;
        },
        set(t, key, value) {
            const raw = value && value[RAW] ? value[RAW] : value;
            if (t[key] !== raw || !(key in t)) {
                t[key] = raw;
                scheduleRender();
            }
            return true;
        },
        deleteProperty(t, key) {
            if (key in t) {
                delete t[key];
                scheduleRender();
            }
            return true;
        },
    });
    proxyCache.set(target, proxy);
    return proxy;
}

// ── State ──────────────────────────────────────────────────────────────────────────────────────
function getInitialState() {
    return {
        // Config Options
        maxWeight: 0,
        totalSlots: 0,
        // Escape Key
        isInventoryOpen: false,
        // Single pane
        isOtherInventoryEmpty: true,
        // Player Inventory
        playerInventory: {},
        inventoryLabel: "Inventory",
        // Other inventory
        otherInventory: {},
        otherInventoryName: "",
        otherInventoryLabel: "Drop",
        otherInventoryMaxWeight: 1000000,
        otherInventorySlots: 100,
        isShopInventory: false,
        // Context Menu
        showContextMenu: false,
        contextMenuPosition: { top: "0px", left: "0px" },
        contextMenuItem: null,
        // Hotbar
        showHotbar: false,
        hotbarItems: [],
        // Notification box
        showNotification: false,
        notificationText: "",
        notificationImage: "",
        notificationType: "added",
        notificationAmount: 1,
        // Required items box
        showRequiredItems: false,
        requiredItems: [],
        // Attachments
        selectedWeapon: null,
        showWeaponAttachments: false,
        selectedWeaponAttachments: [],
        // Dragging and dropping
        currentlyDraggingItem: null,
        currentlyDraggingSlot: null,
        dragStartInventoryType: "player",
        transferAmount: null,
        // Selected slot (Use / Give / Drop buttons), hover tooltip, slot shaking after a refused move
        selectedSlot: null,
        selectedInventory: null,
        tooltip: { slot: null, inventory: "player", style: {} },
        errorFlash: null,
    };
}

const S = reactive(getInitialState());
let ghostElement = null; // the drag ghost is a DOM node, so it lives outside the state

// ── Derived values (computed properties in the old page) ──
function weightOf(inventory) {
    const weight = Object.values(inventory).reduce((total, item) => {
        if (item && item.weight !== undefined && item.amount !== undefined) return total + item.weight * item.amount;
        return total;
    }, 0);
    return isNaN(weight) ? 0 : weight;
}
const playerWeight = () => weightOf(S.playerInventory);
const otherInventoryWeight = () => weightOf(S.otherInventory);

// Under 50% / under 75% / above, drawn with the Vanta meter tones
function weightClass(weight, max) {
    const percentage = (weight / max) * 100;
    if (percentage < 50) return "low";
    if (percentage < 75) return "medium v-meter--warn";
    return "high v-meter--danger";
}

// Eyebrow above the other inventory's title, from its name prefix
function otherInventoryKind() {
    const name = String(S.otherInventoryName || "");
    if (name.startsWith("shop-")) return "Shop";
    if (name.startsWith("trunk-")) return "Trunk";
    if (name.startsWith("glovebox-")) return "Glovebox";
    if (name.startsWith("drop-")) return "Ground";
    if (name.startsWith("otherplayer-")) return "Player";
    return "Storage";
}

// The player item the Use / Give / Drop buttons act on
function selectedPlayerItem() {
    if (S.selectedInventory !== "player" || S.selectedSlot === null) return null;
    return getItemInSlot(S.selectedSlot, "player");
}

function tooltipItem() {
    if (S.tooltip.slot === null) return null;
    return getItemInSlot(S.tooltip.slot, S.tooltip.inventory);
}

function getItemInSlot(slot, inventoryType) {
    if (inventoryType === "player") return S.playerInventory[slot] || null;
    if (inventoryType === "other") return S.otherInventory[slot] || null;
    return null;
}

const getInventoryByType = (inventoryType) => (inventoryType === "player" ? S.playerInventory : S.otherInventory);

function findNextAvailableSlot(inventory) {
    for (let slot = 1; slot <= S.totalSlots; slot++) {
        if (!inventory[slot]) return slot;
    }
    return null;
}

// Items come in as an array or an object keyed by anything; the page keys them by slot
function bySlot(items) {
    const result = {};
    if (Array.isArray(items)) {
        items.forEach((item) => {
            if (item && item.slot) result[item.slot] = item;
        });
    } else if (items && typeof items === "object") {
        for (const key in items) {
            const item = items[key];
            if (item && item.slot) result[item.slot] = item;
        }
    }
    return result;
}

// ── Messages from the client ───────────────────────────────────────────────────────────────────
function openInventory(data) {
    if (S.showHotbar) toggleHotbar(false);

    S.isInventoryOpen = true;
    S.maxWeight = data.maxweight;
    S.totalSlots = data.slots;
    S.playerInventory = data.inventory ? bySlot(data.inventory) : {};
    S.otherInventory = {};

    if (data.other) {
        if (data.other.inventory) S.otherInventory = bySlot(data.other.inventory);
        S.otherInventoryName = data.other.name;
        S.otherInventoryLabel = data.other.label;
        S.otherInventoryMaxWeight = data.other.maxweight;
        S.otherInventorySlots = data.other.slots;
        S.isShopInventory = String(S.otherInventoryName).startsWith("shop-");
        S.isOtherInventoryEmpty = false;
    }
}

function updateInventory(data) {
    S.playerInventory = data.inventory ? bySlot(data.inventory) : {};
    if (data.otherItems) S.otherInventory = bySlot(data.otherItems);
    if (data.errorSlot) inventoryError(data.errorSlot, data.errorInventory); // pass from inventory for from errors
}

async function closeInventory() {
    clearDragData();
    const inventoryName = S.otherInventoryName;
    Object.assign(S, getInitialState());
    try {
        await nuiPost("CloseInventory", { name: inventoryName });
    } catch (error) {
        console.error("Error closing inventory:", error);
    }
}

function toggleHotbar(data) {
    if (data && data.open) {
        S.hotbarItems = data.items;
        S.showHotbar = true;
    } else {
        S.showHotbar = false;
        S.hotbarItems = [];
    }
}

let notificationTimer = null;
function showItemNotification(itemData) {
    S.notificationText = itemData.item.label;
    S.notificationImage = "images/" + itemData.item.image;
    S.notificationType = itemData.type === "add" ? "Received" : itemData.type === "use" ? "Used" : "Removed";
    S.notificationAmount = itemData.amount || 1;
    S.showNotification = true;
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => {
        S.showNotification = false;
    }, 3000);
}

function showRequiredItem(data) {
    if (data.toggle) {
        S.requiredItems = data.items;
        S.showRequiredItems = true;
    } else {
        setTimeout(() => {
            S.showRequiredItems = false;
            S.requiredItems = [];
        }, 100);
    }
}

// Shake the slot red for a second and play the fail sound
function inventoryError(slot, inventory = "player") {
    const flash = { slot: Number(slot), inventory: inventory == "player" ? "player" : "other" };
    S.errorFlash = flash;
    nuiPost("PlayDropFail", {}).catch((error) => console.error("Error playing drop fail:", error));
    setTimeout(() => {
        if (S.errorFlash && S.errorFlash.slot === flash.slot && S.errorFlash.inventory === flash.inventory) S.errorFlash = null;
    }, 1000);
}

// ── Mouse actions ──────────────────────────────────────────────────────────────────────────────
let lastClick = { slot: null, inventory: null, time: 0 }; // double-click detection (see handleMouseDown)

function handleMouseDown(event, slot, inventory) {
    if (event.button === 1) return; // skip middle mouse
    event.preventDefault();
    const itemInSlot = getItemInSlot(slot, inventory);
    if (event.button === 0) {
        // Double-click uses a player item. Detected here rather than with the dblclick event, because the
        // first click redraws the slot and a redrawn element doesn't receive dblclick.
        const now = Date.now();
        const isDouble = lastClick.slot === slot && lastClick.inventory === inventory && now - lastClick.time < 350;
        lastClick = isDouble ? { slot: null, inventory: null, time: 0 } : { slot, inventory, time: now };
        if (isDouble && inventory === "player" && itemInSlot) {
            useItem(itemInSlot);
            return;
        }
        selectSlot(itemInSlot ? slot : null, inventory);
        if (event.shiftKey && itemInSlot) {
            splitAndPlaceItem(itemInSlot, inventory);
        } else {
            startDrag(event, slot, inventory);
        }
    } else if (event.button === 2 && itemInSlot) {
        if (String(S.otherInventoryName).startsWith("shop-")) {
            handlePurchase(slot, itemInSlot.slot, itemInSlot, 1);
            return;
        }
        if (!S.isOtherInventoryEmpty) {
            moveItemBetweenInventories(itemInSlot, inventory);
        } else {
            showContextMenuOptions(event, itemInSlot);
        }
    }
}

// Right click with a second inventory open: move to the first matching stack or free slot over there
function moveItemBetweenInventories(item, sourceInventoryType) {
    const sourceInventory = sourceInventoryType === "player" ? S.playerInventory : S.otherInventory;
    const targetInventory = sourceInventoryType === "player" ? S.otherInventory : S.playerInventory;
    const targetWeight = sourceInventoryType === "player" ? otherInventoryWeight() : playerWeight();
    const maxTargetWeight = sourceInventoryType === "player" ? S.otherInventoryMaxWeight : S.maxWeight;
    const amountToTransfer = S.transferAmount !== null ? S.transferAmount : 1;
    let targetSlot = null;

    const sourceItem = sourceInventory[item.slot];
    if (!sourceItem || sourceItem.amount < amountToTransfer) {
        inventoryError(item.slot);
        return;
    }

    const totalWeightAfterTransfer = targetWeight + sourceItem.weight * amountToTransfer;
    if (totalWeightAfterTransfer > maxTargetWeight) {
        inventoryError(item.slot);
        return;
    }

    if (item.unique) {
        targetSlot = findNextAvailableSlot(targetInventory);
        if (targetSlot === null) {
            inventoryError(item.slot);
            return;
        }
        targetInventory[targetSlot] = { ...item, inventory: sourceInventoryType === "player" ? "other" : "player", amount: amountToTransfer, slot: targetSlot };
    } else {
        const targetItemKey = Object.keys(targetInventory).find((key) => targetInventory[key] && targetInventory[key].name === item.name);
        const targetItem = targetInventory[targetItemKey];

        if (!targetItem) {
            targetSlot = findNextAvailableSlot(targetInventory);
            if (targetSlot === null) {
                inventoryError(item.slot);
                return;
            }
            targetInventory[targetSlot] = { ...item, inventory: sourceInventoryType === "player" ? "other" : "player", amount: amountToTransfer, slot: targetSlot };
        } else {
            targetItem.amount += amountToTransfer;
            targetSlot = targetItem.slot;
        }
    }

    sourceItem.amount -= amountToTransfer;
    if (sourceItem.amount <= 0) delete sourceInventory[item.slot];

    postInventoryData(sourceInventoryType, sourceInventoryType === "player" ? "other" : "player", item.slot, targetSlot, sourceItem.amount, amountToTransfer);
}

function startDrag(event, slot, inventoryType) {
    event.preventDefault();
    const item = getItemInSlot(slot, inventoryType);
    if (!item) return;
    const slotElement = event.target.closest(".item-slot");
    if (!slotElement) return;
    clearDragData();
    ghostElement = createGhostElement(slotElement);
    // The ghost lives in the zoomed layer, so its position is in 1080p units
    document.getElementById("drag-layer").appendChild(ghostElement);
    moveGhost(event);
    hideTooltip();
    S.currentlyDraggingItem = item;
    S.currentlyDraggingSlot = slot;
    S.dragStartInventoryType = inventoryType;
    S.showContextMenu = false;
}

function createGhostElement(slotElement) {
    const ghost = slotElement.cloneNode(true);
    ghost.classList.remove("is-selected", "error", "invalid-slot-highlight");
    ghost.classList.add("dragged-item");
    Object.assign(ghost.style, {
        position: "absolute",
        pointerEvents: "none",
        opacity: "0.7",
        zIndex: "1000",
        width: getComputedStyle(slotElement).width,
        height: getComputedStyle(slotElement).height,
        boxSizing: "border-box",
    });
    return ghost;
}

function moveGhost(event) {
    if (!ghostElement) return;
    ghostElement.style.left = `${toLocal(event.clientX) - parseFloat(ghostElement.style.width) / 2}px`;
    ghostElement.style.top = `${toLocal(event.clientY) - parseFloat(ghostElement.style.height) / 2}px`;
}

function endDrag(event) {
    if (!S.currentlyDraggingItem) return;

    const elementsUnderCursor = document.elementsFromPoint(event.clientX, event.clientY);
    const playerSlotElement = elementsUnderCursor.find((el) => el.classList.contains("item-slot") && el.closest(".player-inventory-section"));
    const otherSlotElement = elementsUnderCursor.find((el) => el.classList.contains("item-slot") && el.closest(".other-inventory-section"));

    if (playerSlotElement) {
        const targetSlot = Number(playerSlotElement.dataset.slot);
        if (targetSlot && !(targetSlot === S.currentlyDraggingSlot && S.dragStartInventoryType === "player")) {
            handleDropOnPlayerSlot(targetSlot);
        }
    } else if (otherSlotElement) {
        const targetSlot = Number(otherSlotElement.dataset.slot);
        if (targetSlot && !(targetSlot === S.currentlyDraggingSlot && S.dragStartInventoryType === "other")) {
            handleItemDrop("other", targetSlot);
        }
    } else if (S.isOtherInventoryEmpty && S.dragStartInventoryType === "player") {
        // Dropped outside the grid with no other inventory open: drop it on the ground
        const isOverInventoryGrid = elementsUnderCursor.some((el) => el.classList.contains("inventory-grid") || el.classList.contains("item-grid"));
        if (!isOverInventoryGrid) handleDropOnInventoryContainer();
    }

    clearDragData();
}

function handleDropOnPlayerSlot(targetSlot) {
    if (S.isShopInventory && S.dragStartInventoryType === "other") {
        const item = S.currentlyDraggingItem;
        const targetItem = S.playerInventory[targetSlot];
        if ((targetItem && targetItem.name !== item.name) || (targetItem && targetItem.name === item.name && item.unique)) {
            inventoryError(S.currentlyDraggingSlot);
            return;
        }
        handlePurchase(targetSlot, S.currentlyDraggingSlot, item, S.transferAmount);
    } else {
        handleItemDrop("player", targetSlot);
    }
}

async function handleDropOnInventoryContainer() {
    if (!(S.isOtherInventoryEmpty && S.dragStartInventoryType === "player")) return;
    const draggingItem = S.currentlyDraggingItem;
    const fromSlot = S.currentlyDraggingSlot;
    const newItem = { ...draggingItem, amount: draggingItem.amount, slot: 1, inventory: "other" };
    try {
        const response = await nuiPost("DropItem", { ...newItem, fromSlot });
        if (response.data) {
            S.otherInventory[1] = newItem;
            const draggingItemKey = Object.keys(S.playerInventory).find((key) => S.playerInventory[key] === draggingItem);
            if (draggingItemKey) delete S.playerInventory[draggingItemKey];
            S.otherInventoryName = response.data;
            S.otherInventoryLabel = response.data;
            S.isOtherInventoryEmpty = false;
        }
    } catch (error) {
        inventoryError(fromSlot);
    }
}

function clearDragData() {
    if (ghostElement) {
        ghostElement.remove();
        ghostElement = null;
    }
    S.currentlyDraggingItem = null;
    S.currentlyDraggingSlot = null;
}

// Drag-and-drop onto a slot: stack, swap, split off or move. postInventoryData tells the server.
function handleItemDrop(targetInventoryType, targetSlot) {
    try {
        if (S.dragStartInventoryType === "other" && targetInventoryType === "other" && String(S.otherInventoryName).indexOf("shop-") !== -1) return;

        const targetSlotNumber = parseInt(targetSlot, 10);
        if (isNaN(targetSlotNumber)) throw new Error("Invalid target slot number");

        const fromSlot = S.currentlyDraggingSlot;
        const sourceInventory = getInventoryByType(S.dragStartInventoryType);
        const targetInventory = getInventoryByType(targetInventoryType);

        const sourceItem = sourceInventory[fromSlot];
        if (!sourceItem) throw new Error("No item in the source slot to transfer");

        const amountToTransfer = S.transferAmount !== null ? S.transferAmount : sourceItem.amount;
        if (sourceItem.amount < amountToTransfer) throw new Error("Insufficient amount of item in source inventory");

        if (targetInventoryType !== S.dragStartInventoryType) {
            if (targetInventoryType == "other") {
                if (otherInventoryWeight() + sourceItem.weight * amountToTransfer > S.otherInventoryMaxWeight) throw new Error("Insufficient weight capacity in target inventory");
            } else if (playerWeight() + sourceItem.weight * amountToTransfer > S.maxWeight) {
                throw new Error("Insufficient weight capacity in player inventory");
            }
        }

        const targetItem = targetInventory[targetSlotNumber];
        if (targetItem) {
            if (sourceItem.name === targetItem.name && targetItem.unique) {
                inventoryError(fromSlot);
                return;
            }
            if (sourceItem.name === targetItem.name && !targetItem.unique) {
                // stack
                targetItem.amount += amountToTransfer;
                sourceItem.amount -= amountToTransfer;
                if (sourceItem.amount <= 0) delete sourceInventory[fromSlot];
                postInventoryData(S.dragStartInventoryType, targetInventoryType, fromSlot, targetSlotNumber, sourceItem.amount, amountToTransfer);
            } else {
                // swap
                sourceInventory[fromSlot] = targetItem;
                targetInventory[targetSlotNumber] = sourceItem;
                sourceInventory[fromSlot].slot = fromSlot;
                targetInventory[targetSlotNumber].slot = targetSlotNumber;
                postInventoryData(S.dragStartInventoryType, targetInventoryType, fromSlot, targetSlotNumber, sourceItem.amount, targetItem.amount);
            }
        } else {
            // move or split into an empty slot
            sourceItem.amount -= amountToTransfer;
            if (sourceItem.amount <= 0) delete sourceInventory[fromSlot];
            targetInventory[targetSlotNumber] = { ...sourceItem, amount: amountToTransfer, slot: targetSlotNumber };
            postInventoryData(S.dragStartInventoryType, targetInventoryType, fromSlot, targetSlotNumber, sourceItem.amount, amountToTransfer);
        }
    } catch (error) {
        console.error(error.message);
        inventoryError(S.currentlyDraggingSlot);
    } finally {
        clearDragData();
    }
}

async function handlePurchase(targetSlot, sourceSlot, sourceItem, transferAmount) {
    try {
        const response = await nuiPost("AttemptPurchase", {
            item: sourceItem,
            amount: transferAmount || sourceItem.amount,
            shop: S.otherInventoryName,
        });
        if (!response.data) return inventoryError(sourceSlot, "other");

        const sourceInventory = S.otherInventory;
        const targetInventory = S.playerInventory;
        const amountToTransfer = transferAmount !== null ? transferAmount : sourceItem.amount;
        if (sourceItem.amount < amountToTransfer) return inventoryError(sourceSlot, "other");

        const targetItem = targetInventory[targetSlot];
        if (!targetItem || targetItem.name !== sourceItem.name) {
            const foundSlot = Object.keys(targetInventory).find((slot) => targetInventory[slot] && targetInventory[slot].name === sourceItem.name);
            if (foundSlot) {
                targetInventory[foundSlot].amount += amountToTransfer;
            } else if (Object.keys(targetInventory).length < S.totalSlots) {
                const freeSlot = Array.from({ length: S.totalSlots }, (_, i) => i + 1).find((i) => !(i in targetInventory));
                targetInventory[freeSlot] = { ...sourceItem, amount: amountToTransfer, slot: freeSlot };
            } else {
                return inventoryError(sourceSlot, "other");
            }
        } else {
            targetItem.amount += amountToTransfer;
        }
        sourceItem.amount -= amountToTransfer;
        if (sourceItem.amount <= 0) delete sourceInventory[sourceSlot];
    } catch (error) {
        inventoryError(sourceSlot, "other");
    }
}

// "half" / "all" / a number -> how many, or null if invalid
function resolveQuantity(item, quantity) {
    if (quantity === "half") return Math.ceil(item.amount / 2);
    if (quantity === "all") return item.amount;
    if (typeof quantity === "number" && quantity > 0) return quantity;
    console.error("Invalid quantity specified.");
    return null;
}

async function dropItem(item, quantity) {
    if (item && item.name) {
        const playerItemKey = Object.keys(S.playerInventory).find((key) => S.playerInventory[key] && S.playerInventory[key].slot === item.slot);
        let amountToDrop = playerItemKey ? resolveQuantity(item, quantity) : null;
        if (amountToDrop !== null) {
            if (amountToDrop > item.amount) amountToDrop = item.amount;
            const newItem = { ...item, amount: amountToDrop, slot: 1, inventory: "other" };
            try {
                const response = await nuiPost("DropItem", { ...newItem, fromSlot: item.slot });
                if (response.data) {
                    // only the dropped amount leaves (the old page removed the whole stack from view)
                    const remaining = S.playerInventory[playerItemKey];
                    if (remaining) {
                        remaining.amount -= amountToDrop;
                        if (remaining.amount <= 0) delete S.playerInventory[playerItemKey];
                    }
                    S.otherInventory[1] = newItem;
                    S.otherInventoryName = response.data;
                    S.otherInventoryLabel = response.data;
                    S.isOtherInventoryEmpty = false;
                }
            } catch (error) {
                inventoryError(item.slot);
            }
        }
    }
    S.showContextMenu = false;
}

async function useItem(item) {
    if (!item || item.useable === false) return;
    const playerItemKey = Object.keys(S.playerInventory).find((key) => S.playerInventory[key] && S.playerInventory[key].slot === item.slot);
    if (playerItemKey) {
        try {
            await nuiPost("UseItem", { inventory: "player", item });
            if (item.shouldClose) closeInventory();
        } catch (error) {
            console.error("Error using the item: ", error);
        }
    }
    S.showContextMenu = false;
}

function showContextMenuOptions(event, item) {
    event.preventDefault();
    if (S.contextMenuItem && S.contextMenuItem.name === item.name && S.showContextMenu) {
        S.showContextMenu = false;
        S.contextMenuItem = null;
        return;
    }
    // Menu lives in the zoomed layer; keep it on screen (it is about 190 x 240 at 1080p)
    const menuLeft = Math.min(toLocal(event.clientX), toLocal(window.innerWidth) - 200);
    const menuTop = Math.min(toLocal(event.clientY), toLocal(window.innerHeight) - 250);
    S.contextMenuPosition = { top: `${menuTop}px`, left: `${menuLeft}px` };
    S.contextMenuItem = item;
    S.showContextMenu = true;
}

async function giveItem(item, quantity) {
    if (item && item.name) {
        const playerHasItem = Object.values(S.playerInventory).some((invItem) => invItem && invItem.name === item.name);
        if (playerHasItem) {
            const amountToGive = resolveQuantity(item, quantity);
            if (amountToGive === null) return;
            if (amountToGive > item.amount) {
                console.error("Specified quantity exceeds available amount.");
                return;
            }
            try {
                const response = await nuiPost("GiveItem", { item, amount: amountToGive, slot: item.slot, info: item.info });
                if (response.data) {
                    const stack = S.playerInventory[item.slot];
                    if (stack) {
                        stack.amount -= amountToGive;
                        if (stack.amount <= 0) delete S.playerInventory[item.slot];
                    }
                }
            } catch (error) {
                console.error("An error occurred while giving the item:", error);
            }
        } else {
            console.error("Player does not have the item in their inventory. Item cannot be given.");
        }
    }
    S.showContextMenu = false;
}

// Split a stack in two: half (rounded up) goes to the next free slot
function splitAndPlaceItem(item, inventoryType) {
    const inventoryRef = inventoryType === "player" ? S.playerInventory : S.otherInventory;
    if (item && item.amount > 1) {
        const originalSlot = Object.keys(inventoryRef).find((key) => inventoryRef[key] === item);
        if (originalSlot !== undefined) {
            const nextSlot = findNextAvailableSlot(inventoryRef);
            if (nextSlot !== null) {
                const newItem = { ...item, amount: Math.ceil(item.amount / 2), slot: nextSlot };
                const total = item.amount;
                inventoryRef[nextSlot] = newItem;
                inventoryRef[originalSlot] = { ...item, amount: Math.floor(total / 2) };
                postInventoryData(inventoryType, inventoryType, originalSlot, nextSlot, total, newItem.amount);
            }
        }
    }
    S.showContextMenu = false;
}

function copySerial() {
    const item = S.contextMenuItem;
    if (!item || !item.info) return;
    const el = document.createElement("textarea");
    el.value = item.info.serie;
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
    S.showContextMenu = false;
}

function openWeaponAttachments() {
    if (!S.contextMenuItem) return;
    if (!S.showWeaponAttachments) {
        S.selectedWeapon = S.contextMenuItem;
        S.showWeaponAttachments = true;
        nuiPost("GetWeaponData", { weapon: S.selectedWeapon.name, ItemData: S.selectedWeapon })
            .then((response) => {
                const data = response.data;
                if (data && data.AttachmentData !== null && data.AttachmentData !== undefined && data.AttachmentData.length > 0) {
                    S.selectedWeaponAttachments = data.AttachmentData;
                }
            })
            .catch((error) => console.error(error));
    } else {
        closeWeaponAttachments();
    }
    S.showContextMenu = false;
}

function removeAttachment(attachment) {
    if (!S.selectedWeapon) return;
    const index = S.selectedWeaponAttachments.indexOf(attachment);
    if (index !== -1) S.selectedWeaponAttachments.splice(index, 1);
    nuiPost("RemoveAttachment", { AttachmentData: attachment, WeaponData: S.selectedWeapon })
        .then((response) => {
            S.selectedWeapon = response.data.WeaponData;
            if (response.data.Attachments) S.selectedWeaponAttachments = response.data.Attachments;
            const nextSlot = findNextAvailableSlot(S.playerInventory);
            if (nextSlot !== null) {
                response.data.itemInfo.amount = 1;
                S.playerInventory[nextSlot] = response.data.itemInfo;
            }
        })
        .catch((error) => {
            console.error(error);
            S.selectedWeaponAttachments.splice(index, 0, attachment);
        });
}

function closeWeaponAttachments() {
    S.showWeaponAttachments = false;
    S.selectedWeapon = null;
    S.selectedWeaponAttachments = [];
}

function selectSlot(slot, inventory) {
    S.selectedSlot = slot;
    S.selectedInventory = slot === null ? null : inventory;
}

function showTooltip(event, slot, inventory) {
    if (S.currentlyDraggingItem || !getItemInSlot(slot, inventory)) return hideTooltip();
    // Positioned in the zoomed 1080p layer; flips to the other side of the cursor near the screen edges
    const x = toLocal(event.clientX);
    const y = toLocal(event.clientY);
    const width = toLocal(window.innerWidth);
    const height = toLocal(window.innerHeight);
    const style = {};
    if (x > width - 280) style.right = `${width - x + 14}px`;
    else style.left = `${x + 16}px`;
    if (y > height * 0.6) style.bottom = `${height - y + 14}px`;
    else style.top = `${y + 16}px`;
    S.tooltip = { slot, inventory, style };
}

function hideTooltip() {
    if (S.tooltip.slot !== null) S.tooltip = { slot: null, inventory: "player", style: {} };
}

// Middle column buttons: the same actions as the context menu, on the selected player item.
// The amount field picks how many (empty = the whole stack, like dragging).
const selectedAmount = () => (S.transferAmount === null ? "all" : S.transferAmount);

function postInventoryData(fromInventory, toInventory, fromSlot, toSlot, fromAmount, toAmount) {
    const fromInventoryName = fromInventory === "other" ? S.otherInventoryName : fromInventory;
    const toInventoryName = toInventory === "other" ? S.otherInventoryName : toInventory;
    nuiPost("SetInventoryData", { fromInventory: fromInventoryName, toInventory: toInventoryName, fromSlot, toSlot, fromAmount, toAmount })
        .then(() => clearDragData())
        .catch((error) => console.error("Error posting inventory data:", error));
}

// ── Rendering ──────────────────────────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const kg = (grams) => (grams / 1000).toFixed(1);
const styleString = (style) => Object.entries(style).map(([k, v]) => `${k}:${v}`).join(";");

const hasQuality = (item) => !!(item && item.info && typeof item.info === "object" && "quality" in item.info);
const qualityClass = (item) => (item.info.quality > 75 ? "high" : item.info.quality > 25 ? "medium" : "low");
function wearStyle(item) {
    const quality = Math.max(0, Math.min(100, Number(item.info.quality) || 0));
    return `right: calc(8px + (100% - 16px) * ${(100 - quality) / 100})`;
}
const formatKey = (key) => key.replace(/_/g, " ").charAt(0).toUpperCase() + key.slice(1);

function itemArt(item) {
    return `<div class="v-slot__art"><img src="images/${esc(item.image)}" alt="" draggable="false" /></div>`;
}
function wear(item) {
    return hasQuality(item) ? `<div class="v-slot__wear ${qualityClass(item)}" style="${wearStyle(item)}"></div>` : "";
}

function slotHtml(slot, inventory) {
    const item = getItemInSlot(slot, inventory);
    const classes = ["item-slot", "v-slot"];
    if (item) classes.push("is-filled");
    if (item && S.selectedSlot === slot && S.selectedInventory === inventory) classes.push("is-selected");
    if (S.errorFlash && S.errorFlash.slot === slot && S.errorFlash.inventory === inventory) classes.push("error");
    let inner = inventory === "player" && slot <= 5 ? `<span class="v-slot__key">${slot}</span>` : "";
    if (item) {
        const showCount = inventory === "other" && S.isShopInventory ? true : item.amount > 1;
        if (inventory === "other" && S.isShopInventory) inner += `<span class="item-price">$${esc(item.price)}</span>`;
        if (showCount) inner += `<span class="v-slot__count">×${esc(item.amount)}</span>`;
        inner += itemArt(item) + `<div class="v-slot__name">${esc(item.label)}</div>` + wear(item);
    }
    return `<div class="${classes.join(" ")}" data-slot="${slot}" data-inventory="${inventory}">${inner}</div>`;
}

function gridHtml(slots, inventory) {
    let html = "";
    for (let slot = 1; slot <= slots; slot++) html += slotHtml(slot, inventory);
    return html;
}

function weightHtml(weight, max) {
    const width = max ? Math.min((weight / max) * 100, 100) : 0;
    return `<div class="inv-weight">
        <div class="inv-weight__row"><span>Weight</span><span class="v-num">${kg(weight)} / ${kg(max)} kg</span></div>
        <div class="v-meter ${weightClass(weight, max)}"><span style="width: ${width}%"></span></div>
    </div>`;
}

function tooltipContent(item) {
    const raw = item.info && item.info.description ? item.info.description : item.description || "No description available.";
    const description = esc(raw).replace(/\n/g, "<br>");
    let content = `<div class="tip__head"><div class="tip__art"><img src="images/${esc(item.image)}" alt="" /></div>`;
    content += `<div class="tip__text"><div class="tip__title">${esc(item.label)}</div><div class="tip__desc">${description}</div></div></div><dl class="tip__rows">`;
    if (item.info && Object.keys(item.info).length > 0 && item.info.display !== false) {
        for (const [key, value] of Object.entries(item.info)) {
            if (key === "description" || key === "display") continue;
            const shown = key === "attachments" ? (Object.keys(value || {}).length > 0 ? "true" : "false") : typeof value === "object" ? JSON.stringify(value) : value;
            content += `<dt>${esc(formatKey(key))}</dt><dd>${esc(shown)}</dd>`;
        }
    }
    if (item.amount !== undefined) content += `<dt>Amount</dt><dd class="v-num">${esc(item.amount)}</dd>`;
    content += `<dt>Weight</dt><dd class="v-num">${item.weight !== undefined && item.weight !== null ? kg(item.weight) : "N/A"} kg</dd>`;
    if (S.isShopInventory && S.tooltip.inventory === "other" && item.price !== undefined) content += `<dt>Price</dt><dd class="v-num tip__price">$${esc(item.price)}</dd>`;
    return content + `</dl>`;
}

// Each region: element id -> function returning its HTML. Only regions whose HTML changed are replaced.
const REGIONS = {
    playerHeader: () => `<div><div class="v-eyebrow">Player</div><div class="v-title">${esc(S.inventoryLabel)}</div></div>${weightHtml(playerWeight(), S.maxWeight)}`,
    playerGrid: () => gridHtml(S.totalSlots, "player"),
    otherHeader: () => {
        if (S.isOtherInventoryEmpty) return "";
        const right = S.isShopInventory ? `<span class="v-chip v-chip--accent">${icon("cart")}Shop</span>` : weightHtml(otherInventoryWeight(), S.otherInventoryMaxWeight);
        return `<div><div class="v-eyebrow">${otherInventoryKind()}</div><div class="v-title">${esc(S.otherInventoryLabel)}</div></div>${right}`;
    },
    otherGrid: () => (S.isOtherInventoryEmpty ? "" : gridHtml(S.otherInventorySlots, "other")),
    midActions: () => {
        const item = selectedPlayerItem();
        return `<button class="v-btn v-btn--primary v-btn--block" data-mid="use" ${!item || item.useable === false ? "disabled" : ""}>${icon("hand")}Use</button>
            <button class="v-btn v-btn--block" data-mid="give" ${item ? "" : "disabled"}>${icon("give")}Give</button>
            <button class="v-btn v-btn--danger v-btn--block" data-mid="drop" ${item ? "" : "disabled"}>${icon("drop")}Drop</button>
            ${item ? `<div class="inv-mid__selected"><span class="v-faint">Selected</span><b>${esc(item.label)}</b></div>` : ""}
            <dl class="inv-keys">
                <dt><span class="v-kbd">Shift</span> + click</dt><dd>Split</dd>
                <dt>Right click</dt><dd>${S.isOtherInventoryEmpty ? "Menu" : S.isShopInventory ? "Buy" : "Move"}</dd>
                <dt><span class="v-kbd">Esc</span></dt><dd>Close</dd>
            </dl>`;
    },
    tooltip: () => {
        const item = tooltipItem();
        if (!S.isInventoryOpen || !item || S.currentlyDraggingItem || S.showContextMenu) return "";
        return `<div class="inv-tooltip" style="${styleString(S.tooltip.style)}">${tooltipContent(item)}</div>`;
    },
    hotbar: () => {
        if (!S.showHotbar) return "";
        let slots = "";
        for (let slot = 1; slot <= 5; slot++) {
            const item = S.hotbarItems[slot - 1];
            slots += `<div class="item-slot v-slot"><span class="v-slot__key">${slot}</span>${
                item ? `${item.amount > 1 ? `<span class="v-slot__count">×${esc(item.amount)}</span>` : ""}${itemArt(item)}<div class="v-slot__name">${esc(item.label)}</div>${wear(item)}` : ""
            }</div>`;
        }
        return `<div class="hotbar-container"><div class="hotbar v-panel">${slots}</div></div>`;
    },
    itemBox: () => {
        if (!S.showNotification) return "";
        const iconName = S.notificationType === "Received" ? "plus" : S.notificationType === "Used" ? "hand" : "trash";
        return `<div class="notification-container ${S.showHotbar || S.showRequiredItems ? "is-raised" : ""}">
            <div class="notification-slot v-panel is-${esc(S.notificationType.toLowerCase())}">
                <div class="item-slot v-slot"><div class="v-slot__art"><img src="${esc(S.notificationImage)}" alt="" /></div></div>
                <div class="notification-text">
                    <div class="notification-title v-eyebrow"><span>${icon(iconName)}</span>${esc(S.notificationType)}</div>
                    <div class="notification-label">${esc(S.notificationText)}</div>
                </div>
                <div class="notification-amount v-num">×${esc(S.notificationAmount)}</div>
            </div></div>`;
    },
    required: () => {
        if (!S.showRequiredItems) return "";
        const items = (S.requiredItems || []).map((item) => `<div class="item-slot v-slot">${itemArt(item)}<div class="v-slot__name">${esc(item.label)}</div></div>`).join("");
        return `<div class="required-item-container"><div class="required-item v-panel"><div class="v-eyebrow required-item__title">Required</div><div class="required-item__row">${items}</div></div></div>`;
    },
    attachments: () => {
        const weapon = S.selectedWeapon;
        if (!S.showWeaponAttachments || !weapon) return "";
        const list = S.selectedWeaponAttachments;
        const grid = list.length
            ? `<div class="weapon-attachments__grid v-grid">${list
                  .map((a, i) => `<div class="attachment-slot v-slot" data-attachment="${i}" title="Remove ${esc(a.label || a.attachment)}"><div class="v-slot__art"><img src="images/${esc(a.attachment)}.png" alt="" /></div><div class="v-slot__name">${esc(a.label || a.attachment)}</div></div>`)
                  .join("")}</div><div class="v-faint weapon-attachments__hint">Click an attachment to remove it.</div>`
            : `<div class="v-faint weapon-attachments__empty">No attachments fitted.</div>`;
        return `<div class="weapon-attachments v-panel v-screen-in">
            <div class="inventory-header"><div><div class="v-eyebrow">Attachments</div><div class="v-title">${esc(weapon.label)}</div></div>
                <button class="icon-button" title="Close" data-act="close-attachments">${icon("x")}</button></div>
            <div class="weapon-attachments__weapon"><img class="weapon" src="images/${esc(weapon.image)}" alt="" /></div>
            ${grid}</div>`;
    },
    contextMenu: () => {
        const item = S.contextMenuItem;
        if (!S.showContextMenu || !item) return "";
        const isWeapon = String(item.name).includes("weapon_");
        const sub = (action) => `<ul class="submenu v-panel">
            <li data-act="${action}" data-qty="1">Single</li><li data-act="${action}" data-qty="half">Half</li><li data-act="${action}" data-qty="all">All</li></ul>`;
        return `<ul class="context-menu v-panel" style="top: ${S.contextMenuPosition.top}; left: ${S.contextMenuPosition.left}">
            ${item.useable ? `<li data-act="use"><span>${icon("hand")}</span>Use</li>` : ""}
            <li><span>${icon("give")}</span>Give<span class="context-menu__more">${icon("chevron")}</span>${sub("give")}</li>
            <li><span>${icon("drop")}</span>Drop<span class="context-menu__more">${icon("chevron")}</span>${sub("drop")}</li>
            <li data-act="split"><span>${icon("split")}</span>Split</li>
            ${isWeapon ? `<li data-act="copy"><span>${icon("copy")}</span>Copy Serial</li><li data-act="attachments"><span>${icon("wrench")}</span>Attachments</li>` : ""}
        </ul>`;
    },
};

const lastHtml = {};
let wasOpen = false;

function render() {
    const container = $("inventory");
    container.style.display = S.isInventoryOpen ? "" : "none";
    container.classList.toggle("is-single", S.isOtherInventoryEmpty);
    $("otherSection").style.display = S.isOtherInventoryEmpty ? "none" : "";

    // replay the panels' fade-in each time the inventory opens
    if (S.isInventoryOpen && !wasOpen) {
        container.querySelectorAll(".v-screen-in").forEach((el) => {
            el.classList.remove("v-screen-in");
            void el.offsetWidth;
            el.classList.add("v-screen-in");
        });
    }
    wasOpen = S.isInventoryOpen;

    for (const [id, build] of Object.entries(REGIONS)) {
        const html = build();
        if (lastHtml[id] !== html) {
            $(id).innerHTML = html;
            lastHtml[id] = html;
        }
    }

    // the amount box is never rebuilt (so it keeps focus); just keep it in step with the state
    const input = $("transfer-amount");
    const value = S.transferAmount === null ? "" : String(S.transferAmount);
    if (document.activeElement !== input && input.value !== value) input.value = value;
    $("clearAmount").style.display = S.transferAmount === null ? "none" : "";
}

// ── Events ─────────────────────────────────────────────────────────────────────────────────────
$("clearAmount").innerHTML = icon("x");

$("inventory").addEventListener("mousedown", (event) => {
    const slotEl = event.target.closest(".player-inventory-section .item-slot, .other-inventory-section .item-slot");
    if (slotEl) handleMouseDown(event, Number(slotEl.dataset.slot), slotEl.dataset.inventory);
    if (event.button === 0 && S.showContextMenu && !event.target.closest(".context-menu")) S.showContextMenu = false;
});

window.addEventListener("mousemove", (event) => {
    moveGhost(event);
    const slotEl = S.isInventoryOpen && event.target.closest && event.target.closest(".player-inventory-section .item-slot, .other-inventory-section .item-slot");
    if (slotEl) showTooltip(event, Number(slotEl.dataset.slot), slotEl.dataset.inventory);
    else hideTooltip();
});

window.addEventListener("mouseup", endDrag);
window.addEventListener("contextmenu", (event) => event.preventDefault());

$("midActions").addEventListener("click", (event) => {
    const button = event.target.closest("[data-mid]");
    const item = selectedPlayerItem();
    if (!button || button.disabled || !item) return;
    if (button.dataset.mid === "use") useItem(item);
    if (button.dataset.mid === "give") giveItem(item, selectedAmount());
    if (button.dataset.mid === "drop") dropItem(item, selectedAmount());
});

$("transfer-amount").addEventListener("input", (event) => {
    const raw = event.target.value;
    if (raw === "") {
        S.transferAmount = null; // empty means the whole stack
        return;
    }
    const amount = Math.floor(Number(raw));
    S.transferAmount = amount >= 1 ? amount : 1;
    if (!(amount >= 1)) event.target.value = "1";
});

$("clearAmount").addEventListener("click", () => {
    S.transferAmount = null;
    $("transfer-amount").value = "";
});

$("contextMenu").addEventListener("mousedown", (event) => event.stopPropagation());
$("contextMenu").addEventListener("click", (event) => {
    const entry = event.target.closest("[data-act]");
    const item = S.contextMenuItem;
    if (!entry || !item) return;
    const qty = entry.dataset.qty === "1" ? 1 : entry.dataset.qty;
    switch (entry.dataset.act) {
        case "use": return useItem(item);
        case "give": return giveItem(item, qty);
        case "drop": return dropItem(item, qty);
        case "split": return splitAndPlaceItem(item, "player");
        case "copy": return copySerial();
        case "attachments": return openWeaponAttachments();
    }
});

$("attachments").addEventListener("click", (event) => {
    if (event.target.closest('[data-act="close-attachments"]')) return closeWeaponAttachments();
    const slot = event.target.closest("[data-attachment]");
    if (slot) removeAttachment(S.selectedWeaponAttachments[Number(slot.dataset.attachment)]);
});

window.addEventListener("keydown", (event) => {
    if ((event.key === "Escape" || event.key === "Tab") && S.isInventoryOpen) {
        if (event.key === "Tab") event.preventDefault();
        closeInventory();
    }
});

window.addEventListener("message", (event) => {
    switch (event.data.action) {
        case "open":
            return openInventory(event.data);
        case "close":
            return closeInventory();
        case "update":
            return updateInventory(event.data);
        case "toggleHotbar":
            return toggleHotbar(event.data);
        case "itemBox":
            return showItemNotification(event.data);
        case "requiredItem":
            return showRequiredItem(event.data);
        default:
            console.warn(`Unexpected action: ${event.data.action}`);
    }
});

render();

// ── Preview mode (page opened in a normal browser, no FiveM) ──────────────────────────────
// Sends the same `message` events the Lua client sends, with sample items, and answers the NUI
// callbacks locally. URL hash picks a scene: #trunk (default), #shop, #pockets, #hotbar, #popups.
// Press I to reopen the inventory after closing it with Escape / Tab.
function previewItem(slot, name, label, amount, weight, extra = {}) {
    return { slot, name, label, amount, weight, image: `${name}.png`, type: "item", useable: true, unique: false, shouldClose: false, info: {}, description: "", ...extra };
}

const PREVIEW_PLAYER = [
    previewItem(1, "phone", "Phone", 1, 700, { unique: true, description: "Stay connected." }),
    previewItem(2, "water_bottle", "Bottle of Water", 3, 500, { description: "For all the thirsty out there." }),
    previewItem(3, "sandwich", "Sandwich", 2, 200, { description: "Nice bread for your stomach." }),
    previewItem(4, "weapon_pistol", "Walther P99", 1, 1000, {
        type: "weapon",
        unique: true,
        shouldClose: true,
        description: "A small firearm designed to be held in one hand.",
        info: { serie: "12ABC3DE456FGHI", quality: 82, ammo: 12, attachments: [{ component: "COMPONENT_AT_PI_FLSH", label: "Flashlight" }] },
    }),
    previewItem(5, "radio", "Radio", 1, 2000, { unique: true, description: "You can communicate with this through a signal." }),
    previewItem(7, "id_card", "ID Card", 1, 0, {
        unique: true,
        useable: true,
        description: "A card containing all your information.",
        info: { citizenid: "ABC12345", firstname: "Jane", lastname: "Doe", birthdate: "1995-04-12", gender: 1, nationality: "United States" },
    }),
    previewItem(8, "bandage", "Bandage", 6, 100, { description: "A bandage works every time." }),
    previewItem(11, "lockpick", "Lockpick", 2, 300, { description: "Very useful if you lose your keys a lot." }),
    previewItem(13, "markedbills", "Marked Money", 4, 1000, { unique: true, useable: false, description: "Money?", info: { worth: 1850 } }),
    previewItem(16, "weapon_crowbar", "Crowbar", 1, 1000, { type: "weapon", unique: true, info: { serie: "88CRW4B0R", quality: 21 } }),
];

const PREVIEW_TRUNK = [
    previewItem(1, "repairkit", "Repairkit", 1, 2500, { description: "A nice toolbox with stuff to repair your vehicle." }),
    previewItem(2, "water_bottle", "Bottle of Water", 12, 500, { description: "For all the thirsty out there." }),
    previewItem(6, "firstaid", "First Aid", 2, 2500, { description: "You can use this First Aid kit to get people back on their feet." }),
    previewItem(7, "tosti", "Grilled Cheese Sandwich", 4, 200, { description: "Nice to eat." }),
    previewItem(9, "goldbar", "Gold Bar", 3, 7000, { useable: false, description: "Looks pretty expensive to me." }),
];

const PREVIEW_SHOP = [
    previewItem(1, "water_bottle", "Bottle of Water", 50, 500, { price: 2 }),
    previewItem(2, "sandwich", "Sandwich", 50, 200, { price: 3 }),
    previewItem(3, "tosti", "Grilled Cheese Sandwich", 50, 200, { price: 4 }),
    previewItem(4, "cola", "Cola", 50, 500, { price: 2 }),
    previewItem(5, "coffee", "Coffee", 50, 200, { price: 3 }),
    previewItem(6, "twerks_candy", "Twerks", 50, 100, { price: 2 }),
    previewItem(7, "snikkel_candy", "Snikkel", 50, 100, { price: 2 }),
    previewItem(8, "bandage", "Bandage", 50, 100, { price: 25 }),
    previewItem(9, "lockpick", "Lockpick", 20, 300, { price: 120 }),
];

function previewReply(callback, body) {
    console.info(`[preview] NUI callback ${callback}`, JSON.stringify(body));
    switch (callback) {
        case "DropItem":
            return "drop-1";
        case "AttemptPurchase":
        case "GiveItem":
            return true;
        case "GetWeaponData":
            return {
                WeaponData: { name: body.weapon },
                AttachmentData: [
                    { attachment: "clip_attachment", label: "Extended Clip" },
                    { attachment: "flashlight_attachment", label: "Flashlight" },
                    { attachment: "suppressor_attachment", label: "Suppressor" },
                ],
            };
        case "RemoveAttachment":
            return {
                WeaponData: body.WeaponData,
                itemInfo: { name: body.AttachmentData.attachment, label: body.AttachmentData.label, image: `${body.AttachmentData.attachment}.png`, weight: 1000, info: {}, useable: false },
            };
        default:
            return "ok";
    }
}

function previewOpen() {
    const scene = location.hash.replace("#", "") || "trunk";
    const send = (data) => window.dispatchEvent(new MessageEvent("message", { data: JSON.parse(JSON.stringify(data)) }));
    const open = { action: "open", inventory: PREVIEW_PLAYER, slots: 40, maxweight: 120000 };
    if (scene === "shop") open.other = { name: "shop-247supermarket", label: "24/7 Supermarket", maxweight: 900000, slots: PREVIEW_SHOP.length, inventory: PREVIEW_SHOP };
    else if (scene === "trunk") open.other = { name: "trunk-VNT042", label: "Sultan · VNT 042", maxweight: 250000, slots: 30, inventory: PREVIEW_TRUNK };

    if (scene === "hotbar" || scene === "popups") {
        send({ action: "toggleHotbar", open: true, items: PREVIEW_PLAYER.filter((item) => item.slot <= 5).sort((a, b) => a.slot - b.slot) });
        if (scene === "popups") {
            send({ action: "requiredItem", toggle: true, items: [{ item: "lockpick", label: "Lockpick", image: "lockpick.png" }, { item: "repairkit", label: "Repairkit", image: "repairkit.png" }] });
            const boxes = [["add", "water_bottle", "Bottle of Water", 3], ["use", "bandage", "Bandage", 1], ["remove", "lockpick", "Lockpick", 1]];
            boxes.forEach(([type, name, label, amount], i) => setTimeout(() => send({ action: "itemBox", type, amount, item: { name, label, image: `${name}.png` } }), i * 3200));
        }
        return;
    }
    send(open);
}

if (IS_PREVIEW) {
    document.body.classList.add("is-preview");
    previewOpen();
    window.addEventListener("hashchange", () => {
        window.dispatchEvent(new MessageEvent("message", { data: { action: "toggleHotbar", open: false } }));
        window.dispatchEvent(new MessageEvent("message", { data: { action: "requiredItem", toggle: false } }));
        window.dispatchEvent(new MessageEvent("message", { data: { action: "close" } }));
        setTimeout(previewOpen, 150);
    });
    window.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() === "i" && event.target.tagName !== "INPUT") previewOpen();
    });
}

// Accent colour: in game, ask the resource for Config.UI.Accent from vanta-core
if (typeof window.GetParentResourceName === 'function') {
    fetch('https://' + GetParentResourceName() + '/vantaAccent', { method: 'POST', body: '{}' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            if (d && typeof d.accent === 'string' && /^#[0-9a-f]{3,8}$/i.test(d.accent)) {
                document.documentElement.style.setProperty('--v-accent', d.accent);
            }
        })
        .catch(function () { /* keep the default accent */ });
}
