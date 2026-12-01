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

// ── NUI callbacks: same endpoints and JSON bodies as before (axios replaced by fetch) ──
// Resolves to { data } like axios did: the callback's JSON reply, or its raw text if it isn't JSON.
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

const InventoryContainer = Vue.createApp({
    data() {
        return this.getInitialState();
    },
    computed: {
        playerWeight() {
            const weight = Object.values(this.playerInventory).reduce((total, item) => {
                if (item && item.weight !== undefined && item.amount !== undefined) {
                    return total + item.weight * item.amount;
                }
                return total;
            }, 0);
            return isNaN(weight) ? 0 : weight;
        },
        otherInventoryWeight() {
            const weight = Object.values(this.otherInventory).reduce((total, item) => {
                if (item && item.weight !== undefined && item.amount !== undefined) {
                    return total + item.weight * item.amount;
                }
                return total;
            }, 0);
            return isNaN(weight) ? 0 : weight;
        },
        // Same thresholds as before (under 50% / under 75% / above), drawn with the Vanta meter tones
        weightBarClass() {
            const weightPercentage = (this.playerWeight / this.maxWeight) * 100;
            if (weightPercentage < 50) {
                return "low";
            } else if (weightPercentage < 75) {
                return "medium v-meter--warn";
            } else {
                return "high v-meter--danger";
            }
        },
        otherWeightBarClass() {
            const weightPercentage = (this.otherInventoryWeight / this.otherInventoryMaxWeight) * 100;
            if (weightPercentage < 50) {
                return "low";
            } else if (weightPercentage < 75) {
                return "medium v-meter--warn";
            } else {
                return "high v-meter--danger";
            }
        },
        shouldCenterInventory() {
            return this.isOtherInventoryEmpty;
        },
        // Eyebrow above the other inventory's title, from its name prefix
        otherInventoryKind() {
            const name = String(this.otherInventoryName || "");
            if (name.startsWith("shop-")) return "Shop";
            if (name.startsWith("trunk-")) return "Trunk";
            if (name.startsWith("glovebox-")) return "Glovebox";
            if (name.startsWith("drop-")) return "Ground";
            if (name.startsWith("otherplayer-")) return "Player";
            return "Storage";
        },
        // The player item the Use / Give / Drop buttons act on
        selectedPlayerItem() {
            if (this.selectedInventory !== "player" || this.selectedSlot === null) return null;
            return this.getItemInSlot(this.selectedSlot, "player");
        },
        tooltipItem() {
            if (this.tooltip.slot === null) return null;
            return this.getItemInSlot(this.tooltip.slot, this.tooltip.inventory);
        },
        notificationIcon() {
            return this.notificationType === "Received" ? "plus" : this.notificationType === "Used" ? "hand" : "trash";
        },
    },
    watch: {
        transferAmount(newVal) {
            if (newVal !== null && newVal < 1) this.transferAmount = 1;
        },
    },
    methods: {
        getInitialState() {
            return {
                // Config Options
                maxWeight: 0,
                totalSlots: 0,
                // Escape Key
                isInventoryOpen: false,
                // Single pane
                isOtherInventoryEmpty: true,
                // Error handling
                errorSlot: null,
                // Player Inventory
                playerInventory: {},
                inventoryLabel: "Inventory",
                totalWeight: 0,
                // Other inventory
                otherInventory: {},
                otherInventoryName: "",
                otherInventoryLabel: "Drop",
                otherInventoryMaxWeight: 1000000,
                otherInventorySlots: 100,
                isShopInventory: false,
                // Where item is coming from
                inventory: "",
                // Context Menu
                showContextMenu: false,
                contextMenuPosition: { top: "0px", left: "0px" },
                contextMenuItem: null,
                showSubmenu: false,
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
                dragStartX: 0,
                dragStartY: 0,
                ghostElement: null,
                dragStartInventoryType: "player",
                transferAmount: null,
                // Selected slot (Use / Give / Drop buttons) and hover tooltip
                selectedSlot: null,
                selectedInventory: null,
                tooltip: { slot: null, inventory: "player", style: {} },
            };
        },
        openInventory(data) {
            if (this.showHotbar) {
                this.toggleHotbar(false);
            }

            this.isInventoryOpen = true;
            this.maxWeight = data.maxweight;
            this.totalSlots = data.slots;
            this.playerInventory = {};
            this.otherInventory = {};

            if (data.inventory) {
                if (Array.isArray(data.inventory)) {
                    data.inventory.forEach((item) => {
                        if (item && item.slot) {
                            this.playerInventory[item.slot] = item;
                        }
                    });
                } else if (typeof data.inventory === "object") {
                    for (const key in data.inventory) {
                        const item = data.inventory[key];
                        if (item && item.slot) {
                            this.playerInventory[item.slot] = item;
                        }
                    }
                }
            }

            if (data.other) {
                if (data.other && data.other.inventory) {
                    if (Array.isArray(data.other.inventory)) {
                        data.other.inventory.forEach((item) => {
                            if (item && item.slot) {
                                this.otherInventory[item.slot] = item;
                            }
                        });
                    } else if (typeof data.other.inventory === "object") {
                        for (const key in data.other.inventory) {
                            const item = data.other.inventory[key];
                            if (item && item.slot) {
                                this.otherInventory[item.slot] = item;
                            }
                        }
                    }
                }

                this.otherInventoryName = data.other.name;
                this.otherInventoryLabel = data.other.label;
                this.otherInventoryMaxWeight = data.other.maxweight;
                this.otherInventorySlots = data.other.slots;

                if (this.otherInventoryName.startsWith("shop-")) {
                    this.isShopInventory = true;
                } else {
                    this.isShopInventory = false;
                }

                this.isOtherInventoryEmpty = false;
            }
        },
        updateInventory(data) {
            this.playerInventory = {};

            if (data.inventory) {
                if (Array.isArray(data.inventory)) {
                    data.inventory.forEach((item) => {
                        if (item && item.slot) {
                            this.playerInventory[item.slot] = item;
                        }
                    });
                } else if (typeof data.inventory === "object") {
                    for (const key in data.inventory) {
                        const item = data.inventory[key];
                        if (item && item.slot) {
                            this.playerInventory[item.slot] = item;
                        }
                    }
                }
            }

            if (data.otherItems) {
                this.otherInventory = {};
                if (Array.isArray(data.otherItems)) {
                    data.otherItems.forEach((item) => {
                        if (item && item.slot) {
                            this.otherInventory[item.slot] = item;
                        }
                    });
                } else if (typeof data.otherItems === "object") {
                    for (const key in data.otherItems) {
                        const item = data.otherItems[key];
                        if (item && item.slot) {
                            this.otherInventory[item.slot] = item;
                        }
                    }
                }
            }

            if (data.errorSlot)
                this.inventoryError(data.errorSlot, data.errorInventory); // pass from inventory for from errors
        },
        async closeInventory() {
            this.clearDragData();
            let inventoryName = this.otherInventoryName;
            Object.assign(this, this.getInitialState());
            try {
                await nuiPost("CloseInventory", { name: inventoryName });
            } catch (error) {
                console.error("Error closing inventory:", error);
            }
        },
        clearTransferAmount() {
            this.transferAmount = null;
        },
        getItemInSlot(slot, inventoryType) {
            if (inventoryType === "player") {
                return this.playerInventory[slot] || null;
            } else if (inventoryType === "other") {
                return this.otherInventory[slot] || null;
            }
            return null;
        },
        getHotbarItemInSlot(slot) {
            return this.hotbarItems[slot - 1] || null;
        },
        containerMouseDownAction(event) {
            if (event.button === 0 && this.showContextMenu) {
                this.showContextMenu = false;
            }
        },
        handleMouseDown(event, slot, inventory) {
            if (event.button === 1) return; // skip middle mouse
            event.preventDefault();
            const itemInSlot = this.getItemInSlot(slot, inventory);
            if (event.button === 0) {
                this.selectSlot(itemInSlot ? slot : null, inventory);
                if (event.shiftKey && itemInSlot) {
                    this.splitAndPlaceItem(itemInSlot, inventory);
                } else {
                    this.startDrag(event, slot, inventory);
                }
            } else if (event.button === 2 && itemInSlot) {
                if (this.otherInventoryName.startsWith("shop-")) {
                    this.handlePurchase(slot, itemInSlot.slot, itemInSlot, 1);
                    return;
                }
                if (!this.isOtherInventoryEmpty) {
                    this.moveItemBetweenInventories(itemInSlot, inventory);
                } else {
                    this.showContextMenuOptions(event, itemInSlot);
                }
            }
        },
        moveItemBetweenInventories(item, sourceInventoryType) {
            const sourceInventory = sourceInventoryType === "player" ? this.playerInventory : this.otherInventory;
            const targetInventory = sourceInventoryType === "player" ? this.otherInventory : this.playerInventory;
            const targetWeight = sourceInventoryType === "player" ? this.otherInventoryWeight : this.playerWeight;
            const maxTargetWeight = sourceInventoryType === "player" ? this.otherInventoryMaxWeight : this.maxWeight;
            const amountToTransfer = this.transferAmount !== null ? this.transferAmount : 1;
            let targetSlot = null;

            const sourceItem = sourceInventory[item.slot];
            if (!sourceItem || sourceItem.amount < amountToTransfer) {
                this.inventoryError(item.slot);
                return;
            }

            const totalWeightAfterTransfer = targetWeight + sourceItem.weight * amountToTransfer;

            if (totalWeightAfterTransfer > maxTargetWeight) {
                this.inventoryError(item.slot);
                return;
            }

            if (item.unique) {
                targetSlot = this.findNextAvailableSlot(targetInventory);
                if (targetSlot === null) {
                    this.inventoryError(item.slot);
                    return;
                }

                const newItem = {
                    ...item,
                    inventory: sourceInventoryType === "player" ? "other" : "player",
                    amount: amountToTransfer,
                };
                targetInventory[targetSlot] = newItem;
                newItem.slot = targetSlot;
            } else {
                const targetItemKey = Object.keys(targetInventory).find((key) => targetInventory[key] && targetInventory[key].name === item.name);
                const targetItem = targetInventory[targetItemKey];

                if (!targetItem) {
                    const newItem = {
                        ...item,
                        inventory: sourceInventoryType === "player" ? "other" : "player",
                        amount: amountToTransfer,
                    };

                    targetSlot = this.findNextAvailableSlot(targetInventory);
                    if (targetSlot === null) {
                        this.inventoryError(item.slot);
                        return;
                    }

                    targetInventory[targetSlot] = newItem;
                    newItem.slot = targetSlot;
                } else {
                    targetItem.amount += amountToTransfer;
                    targetSlot = targetItem.slot;
                }
            }

            sourceItem.amount -= amountToTransfer;

            if (sourceItem.amount <= 0) {
                delete sourceInventory[item.slot];
            }

            this.postInventoryData(sourceInventoryType, sourceInventoryType === "player" ? "other" : "player", item.slot, targetSlot, sourceItem.amount, amountToTransfer);
        },
        startDrag(event, slot, inventoryType) {
            event.preventDefault();
            const item = this.getItemInSlot(slot, inventoryType);
            if (!item) return;
            const slotElement = event.target.closest(".item-slot");
            if (!slotElement) return;
            const ghostElement = this.createGhostElement(slotElement);
            // The ghost lives in the zoomed layer, so its position is in 1080p units
            document.getElementById("drag-layer").appendChild(ghostElement);
            const offsetX = parseFloat(ghostElement.style.width) / 2;
            const offsetY = parseFloat(ghostElement.style.height) / 2;
            ghostElement.style.left = `${toLocal(event.clientX) - offsetX}px`;
            ghostElement.style.top = `${toLocal(event.clientY) - offsetY}px`;
            this.ghostElement = Vue.markRaw(ghostElement);
            this.hideTooltip();
            this.currentlyDraggingItem = item;
            this.currentlyDraggingSlot = slot;
            this.dragStartX = event.clientX;
            this.dragStartY = event.clientY;
            this.dragStartInventoryType = inventoryType;
            this.showContextMenu = false;
        },
        createGhostElement(slotElement) {
            const ghostElement = slotElement.cloneNode(true);
            ghostElement.classList.remove("is-selected", "error", "invalid-slot-highlight");
            ghostElement.classList.add("dragged-item");
            ghostElement.style.position = "absolute";
            ghostElement.style.pointerEvents = "none";
            ghostElement.style.opacity = "0.7";
            ghostElement.style.zIndex = "1000";
            ghostElement.style.width = getComputedStyle(slotElement).width;
            ghostElement.style.height = getComputedStyle(slotElement).height;
            ghostElement.style.boxSizing = "border-box";
            return ghostElement;
        },
        drag(event) {
            if (!this.currentlyDraggingItem) return;
            const centeredX = toLocal(event.clientX) - parseFloat(this.ghostElement.style.width) / 2;
            const centeredY = toLocal(event.clientY) - parseFloat(this.ghostElement.style.height) / 2;
            this.ghostElement.style.left = `${centeredX}px`;
            this.ghostElement.style.top = `${centeredY}px`;
        },
        endDrag(event) {
            if (!this.currentlyDraggingItem) {
                return;
            }

            const elementsUnderCursor = document.elementsFromPoint(event.clientX, event.clientY);

            const playerSlotElement = elementsUnderCursor.find((el) => el.classList.contains("item-slot") && el.closest(".player-inventory-section"));

            const otherSlotElement = elementsUnderCursor.find((el) => el.classList.contains("item-slot") && el.closest(".other-inventory-section"));

            if (playerSlotElement) {
                const targetSlot = Number(playerSlotElement.dataset.slot);
                if (targetSlot && !(targetSlot === this.currentlyDraggingSlot && this.dragStartInventoryType === "player")) {
                    this.handleDropOnPlayerSlot(targetSlot);
                }
            } else if (otherSlotElement) {
                const targetSlot = Number(otherSlotElement.dataset.slot);
                if (targetSlot && !(targetSlot === this.currentlyDraggingSlot && this.dragStartInventoryType === "other")) {
                    this.handleDropOnOtherSlot(targetSlot);
                }
            } else if (this.isOtherInventoryEmpty && this.dragStartInventoryType === "player") {
                const isOverInventoryGrid = elementsUnderCursor.some((el) => el.classList.contains("inventory-grid") || el.classList.contains("item-grid"));

                if (!isOverInventoryGrid) {
                    this.handleDropOnInventoryContainer();
                }
            }

            this.clearDragData();
        },
        handleDropOnPlayerSlot(targetSlot) {
            if (this.isShopInventory && this.dragStartInventoryType === "other") {
                const { currentlyDraggingSlot, currentlyDraggingItem, transferAmount } = this;
                const targetInventory = this.getInventoryByType("player");
                const targetItem = targetInventory[targetSlot];
                if ((targetItem && targetItem.name !== currentlyDraggingItem.name) || (targetItem && targetItem.name === currentlyDraggingItem.name && currentlyDraggingItem.unique)) {
                    this.inventoryError(currentlyDraggingSlot);
                    return;
                }
                this.handlePurchase(targetSlot, currentlyDraggingSlot, currentlyDraggingItem, transferAmount);
            } else {
                this.handleItemDrop("player", targetSlot);
            }
        },
        handleDropOnOtherSlot(targetSlot) {
            this.handleItemDrop("other", targetSlot);
        },
        async handleDropOnInventoryContainer() {
            if (this.isOtherInventoryEmpty && this.dragStartInventoryType === "player") {
                const newItem = {
                    ...this.currentlyDraggingItem,
                    amount: this.currentlyDraggingItem.amount,
                    slot: 1,
                    inventory: "other",
                };
                const draggingItem = this.currentlyDraggingItem;
                try {
                    const response = await nuiPost("DropItem", {
                        ...newItem,
                        fromSlot: this.currentlyDraggingSlot,
                    });

                    if (response.data) {
                        this.otherInventory[1] = newItem;
                        const draggingItemKey = Object.keys(this.playerInventory).find((key) => this.playerInventory[key] === draggingItem);
                        if (draggingItemKey) {
                            delete this.playerInventory[draggingItemKey];
                        }
                        this.otherInventoryName = response.data;
                        this.otherInventoryLabel = response.data;
                        this.isOtherInventoryEmpty = false;
                        this.clearDragData();
                    }
                } catch (error) {
                    this.inventoryError(this.currentlyDraggingSlot);
                }
            }
            this.clearDragData();
        },
        clearDragData() {
            if (this.ghostElement) {
                this.ghostElement.remove();
                this.ghostElement = null;
            }
            this.currentlyDraggingItem = null;
            this.currentlyDraggingSlot = null;
        },
        getInventoryByType(inventoryType) {
            return inventoryType === "player" ? this.playerInventory : this.otherInventory;
        },
        handleItemDrop(targetInventoryType, targetSlot) {
            try {
                const isShop = this.otherInventoryName.indexOf("shop-");
                if (this.dragStartInventoryType === "other" && targetInventoryType === "other" && isShop !== -1) {
                    return;
                }

                const targetSlotNumber = parseInt(targetSlot, 10);
                if (isNaN(targetSlotNumber)) {
                    throw new Error("Invalid target slot number");
                }

                const sourceInventory = this.getInventoryByType(this.dragStartInventoryType);
                const targetInventory = this.getInventoryByType(targetInventoryType);

                const sourceItem = sourceInventory[this.currentlyDraggingSlot];
                if (!sourceItem) {
                    throw new Error("No item in the source slot to transfer");
                }

                const amountToTransfer = this.transferAmount !== null ? this.transferAmount : sourceItem.amount;
                if (sourceItem.amount < amountToTransfer) {
                    throw new Error("Insufficient amount of item in source inventory");
                }

                if (targetInventoryType !== this.dragStartInventoryType) {
                    if (targetInventoryType == "other") {
                        const totalWeightAfterTransfer = this.otherInventoryWeight + sourceItem.weight * amountToTransfer;
                        if (totalWeightAfterTransfer > this.otherInventoryMaxWeight) {
                            throw new Error("Insufficient weight capacity in target inventory");
                        }
                    } else if (targetInventoryType == "player") {
                        const totalWeightAfterTransfer = this.playerWeight + sourceItem.weight * amountToTransfer;
                        if (totalWeightAfterTransfer > this.maxWeight) {
                            throw new Error("Insufficient weight capacity in player inventory");
                        }
                    }
                }

                const targetItem = targetInventory[targetSlotNumber];

                if (targetItem) {
                    if (sourceItem.name === targetItem.name && targetItem.unique) {
                        this.inventoryError(this.currentlyDraggingSlot);
                        return;
                    }
                    if (sourceItem.name === targetItem.name && !targetItem.unique) {
                        targetItem.amount += amountToTransfer;
                        sourceItem.amount -= amountToTransfer;
                        if (sourceItem.amount <= 0) {
                            delete sourceInventory[this.currentlyDraggingSlot];
                        }
                        this.postInventoryData(this.dragStartInventoryType, targetInventoryType, this.currentlyDraggingSlot, targetSlotNumber, sourceItem.amount, amountToTransfer);
                    } else {
                        sourceInventory[this.currentlyDraggingSlot] = targetItem;
                        targetInventory[targetSlotNumber] = sourceItem;
                        sourceInventory[this.currentlyDraggingSlot].slot = this.currentlyDraggingSlot;
                        targetInventory[targetSlotNumber].slot = targetSlotNumber;
                        this.postInventoryData(this.dragStartInventoryType, targetInventoryType, this.currentlyDraggingSlot, targetSlotNumber, sourceItem.amount, targetItem.amount);
                    }
                } else {
                    sourceItem.amount -= amountToTransfer;
                    if (sourceItem.amount <= 0) {
                        delete sourceInventory[this.currentlyDraggingSlot];
                    }
                    targetInventory[targetSlotNumber] = { ...sourceItem, amount: amountToTransfer, slot: targetSlotNumber };
                    this.postInventoryData(this.dragStartInventoryType, targetInventoryType, this.currentlyDraggingSlot, targetSlotNumber, sourceItem.amount, amountToTransfer);
                }
            } catch (error) {
                console.error(error.message);
                this.inventoryError(this.currentlyDraggingSlot);
            } finally {
                this.clearDragData();
            }
        },
        async handlePurchase(targetSlot, sourceSlot, sourceItem, transferAmount) {
            try {
                const response = await nuiPost("AttemptPurchase", {
                    item: sourceItem,
                    amount: transferAmount || sourceItem.amount,
                    shop: this.otherInventoryName,
                });
                if (response.data) {
                    const sourceInventory = this.getInventoryByType("other");
                    const targetInventory = this.getInventoryByType("player");
                    const amountToTransfer = transferAmount !== null ? transferAmount : sourceItem.amount;
                    if (sourceItem.amount < amountToTransfer) {
                        this.inventoryError(sourceSlot, "other");
                        return;
                    }
                    let targetItem = targetInventory[targetSlot];
                    if (!targetItem || targetItem.name !== sourceItem.name) {
                        let foundSlot = Object.keys(targetInventory).find((slot) => targetInventory[slot] && targetInventory[slot].name === sourceItem.name);
                        if (foundSlot) {
                            targetInventory[foundSlot].amount += amountToTransfer;
                        } else {
                            const targetInventoryKeys = Object.keys(targetInventory);
                            if (targetInventoryKeys.length < this.totalSlots) {
                                let freeSlot = Array.from({ length: this.totalSlots }, (_, i) => i + 1).find((i) => !(i in targetInventory));
                                targetInventory[freeSlot] = {
                                    ...sourceItem,
                                    amount: amountToTransfer,
                                };
                            } else {
                                this.inventoryError(sourceSlot, "other");
                                return;
                            }
                        }
                    } else {
                        targetItem.amount += amountToTransfer;
                    }
                    sourceItem.amount -= amountToTransfer;
                    if (sourceItem.amount <= 0) {
                        delete sourceInventory[sourceSlot];
                    }
                } else {
                    this.inventoryError(sourceSlot, "other");
                }
            } catch (error) {
                this.inventoryError(sourceSlot, "other");
            }
        },
        async dropItem(item, quantity) {
            if (item && item.name) {
                const playerItemKey = Object.keys(this.playerInventory).find((key) => this.playerInventory[key] && this.playerInventory[key].slot === item.slot);
                if (playerItemKey) {
                    let amountToGive;

                    if (typeof quantity === "string") {
                        switch (quantity) {
                            case "half":
                                amountToGive = Math.ceil(item.amount / 2);
                                break;
                            case "all":
                                amountToGive = item.amount;
                                break;
                            default:
                                console.error("Invalid quantity specified.");
                                return;
                        }
                    } else if (typeof quantity === "number" && quantity > 0) {
                        amountToGive = quantity;
                    } else {
                        console.error("Invalid quantity type specified.");
                        return;
                    }

                    if (amountToGive > item.amount) {
                        amountToGive = item.amount;
                    }

                    const newItem = {
                        ...item,
                        amount: amountToGive,
                        slot: 1,
                        inventory: "other",
                    };

                    try {
                        const response = await nuiPost("DropItem", {
                            ...newItem,
                            fromSlot: item.slot,
                        });

                        if (response.data) {
                            delete this.playerInventory[playerItemKey];
                            this.otherInventory[1] = newItem;
                            this.otherInventoryName = response.data;
                            this.otherInventoryLabel = response.data;
                            this.isOtherInventoryEmpty = false;
                        }
                    } catch (error) {
                        this.inventoryError(item.slot);
                    }
                }
            }
            this.showContextMenu = false;
        },
        async useItem(item) {
            if (!item || item.useable === false) {
                return;
            }
            const playerItemKey = Object.keys(this.playerInventory).find((key) => this.playerInventory[key] && this.playerInventory[key].slot === item.slot);
            if (playerItemKey) {
                try {
                    await nuiPost("UseItem", {
                        inventory: "player",
                        item: item,
                    });
                    if (item.shouldClose) {
                        this.closeInventory();
                    }
                } catch (error) {
                    console.error("Error using the item: ", error);
                }
            }
            this.showContextMenu = false;
        },
        showContextMenuOptions(event, item) {
            event.preventDefault();
            if (this.contextMenuItem && this.contextMenuItem.name === item.name && this.showContextMenu) {
                this.showContextMenu = false;
                this.contextMenuItem = null;
            } else {
                if (item.inventory === "other") {
                    const matchingItemKey = Object.keys(this.playerInventory).find((key) => this.playerInventory[key].name === item.name);
                    const matchingItem = this.playerInventory[matchingItemKey];

                    if (matchingItem && matchingItem.unique) {
                        const newItemKey = Object.keys(this.playerInventory).length + 1;
                        const newItem = {
                            ...item,
                            inventory: "player",
                            amount: 1,
                        };
                        this.playerInventory[newItemKey] = newItem;
                    } else if (matchingItem) {
                        matchingItem.amount++;
                    } else {
                        const newItemKey = Object.keys(this.playerInventory).length + 1;
                        const newItem = {
                            ...item,
                            inventory: "player",
                            amount: 1,
                        };
                        this.playerInventory[newItemKey] = newItem;
                    }
                    item.amount--;

                    if (item.amount <= 0) {
                        const itemKey = Object.keys(this.otherInventory).find((key) => this.otherInventory[key] === item);
                        if (itemKey) {
                            delete this.otherInventory[itemKey];
                        }
                    }
                }
                // Menu lives in the zoomed layer; keep it on screen (it is about 190 x 240 at 1080p)
                const menuLeft = Math.min(toLocal(event.clientX), toLocal(window.innerWidth) - 200);
                const menuTop = Math.min(toLocal(event.clientY), toLocal(window.innerHeight) - 250);
                this.showContextMenu = true;
                this.contextMenuPosition = {
                    top: `${menuTop}px`,
                    left: `${menuLeft}px`,
                };
                this.contextMenuItem = item;
            }
        },
        async giveItem(item, quantity) {
            if (item && item.name) {
                const selectedItem = item;
                const playerHasItem = Object.values(this.playerInventory).some((invItem) => invItem && invItem.name === selectedItem.name);

                if (playerHasItem) {
                    let amountToGive;
                    if (typeof quantity === "string") {
                        switch (quantity) {
                            case "half":
                                amountToGive = Math.ceil(selectedItem.amount / 2);
                                break;
                            case "all":
                                amountToGive = selectedItem.amount;
                                break;
                            default:
                                console.error("Invalid quantity specified.");
                                return;
                        }
                    } else {
                        amountToGive = quantity;
                    }

                    if (amountToGive > selectedItem.amount) {
                        console.error("Specified quantity exceeds available amount.");
                        return;
                    }

                    try {
                        const response = await nuiPost("GiveItem", {
                            item: selectedItem,
                            amount: amountToGive,
                            slot: selectedItem.slot,
                            info: selectedItem.info,
                        });
                        if (!response.data) return;

                        this.playerInventory[selectedItem.slot].amount -= amountToGive;
                        if (this.playerInventory[selectedItem.slot].amount === 0) {
                            delete this.playerInventory[selectedItem.slot];
                        }
                    } catch (error) {
                        console.error("An error occurred while giving the item:", error);
                    }
                } else {
                    console.error("Player does not have the item in their inventory. Item cannot be given.");
                }
            }
            this.showContextMenu = false;
        },
        findNextAvailableSlot(inventory) {
            for (let slot = 1; slot <= this.totalSlots; slot++) {
                if (!inventory[slot]) {
                    return slot;
                }
            }
            return null;
        },
        splitAndPlaceItem(item, inventoryType) {
            const inventoryRef = inventoryType === "player" ? this.playerInventory : this.otherInventory;
            if (item && item.amount > 1) {
                const originalSlot = Object.keys(inventoryRef).find((key) => inventoryRef[key] === item);
                if (originalSlot !== undefined) {
                    const newItem = { ...item, amount: Math.ceil(item.amount / 2) };
                    const nextSlot = this.findNextAvailableSlot(inventoryRef);
                    if (nextSlot !== null) {
                        inventoryRef[nextSlot] = newItem;
                        inventoryRef[originalSlot] = { ...item, amount: Math.floor(item.amount / 2) };
                        this.postInventoryData(inventoryType, inventoryType, originalSlot, nextSlot, item.amount, newItem.amount);
                    }
                }
            }
            this.showContextMenu = false;
        },
        toggleHotbar(data) {
            if (data.open) {
                this.hotbarItems = data.items;
                this.showHotbar = true;
            } else {
                this.showHotbar = false;
                this.hotbarItems = [];
            }
        },
        showItemNotification(itemData) {
            this.notificationText = itemData.item.label;
            this.notificationImage = "images/" + itemData.item.image;
            this.notificationType = itemData.type === "add" ? "Received" : itemData.type === "use" ? "Used" : "Removed";
            this.notificationAmount = itemData.amount || 1;
            this.showNotification = true;
            setTimeout(() => {
                this.showNotification = false;
            }, 3000);
        },
        showRequiredItem(data) {
            if (data.toggle) {
                this.requiredItems = data.items;
                this.showRequiredItems = true;
            } else {
                setTimeout(() => {
                    this.showRequiredItems = false;
                    this.requiredItems = [];
                }, 100);
            }
        },
        inventoryError(slot, inventory = "player") {
            const slotElement = document.querySelector(`.${inventory == "player" ? "player" : "other"}-inventory-section [data-slot="${slot}"]`);
            if (slotElement) {
                slotElement.classList.add("error");
            }
            nuiPost("PlayDropFail", {}).catch((error) => {
                console.error("Error playing drop fail:", error);
            });
            setTimeout(() => {
                if (slotElement) {
                    slotElement.classList.remove("error");
                }
            }, 1000);
        },
        copySerial() {
            if (!this.contextMenuItem) {
                return;
            }
            const item = this.contextMenuItem;
            if (item) {
                const el = document.createElement("textarea");
                el.value = item.info.serie;
                document.body.appendChild(el);
                el.select();
                document.execCommand("copy");
                document.body.removeChild(el);
            }
        },
        openWeaponAttachments() {
            if (!this.contextMenuItem) {
                return;
            }
            if (!this.showWeaponAttachments) {
                this.selectedWeapon = this.contextMenuItem;
                this.showWeaponAttachments = true;
                nuiPost("GetWeaponData", { weapon: this.selectedWeapon.name, ItemData: this.selectedWeapon })
                    .then((response) => {
                        const data = response.data;
                        if (data.AttachmentData !== null && data.AttachmentData !== undefined) {
                            if (data.AttachmentData.length > 0) {
                                this.selectedWeaponAttachments = data.AttachmentData;
                            }
                        }
                    })
                    .catch((error) => {
                        console.error(error);
                    });
            } else {
                this.showWeaponAttachments = false;
                this.selectedWeapon = null;
                this.selectedWeaponAttachments = [];
            }
        },
        removeAttachment(attachment) {
            if (!this.selectedWeapon) {
                return;
            }
            const index = this.selectedWeaponAttachments.indexOf(attachment);
            if (index !== -1) {
                this.selectedWeaponAttachments.splice(index, 1);
            }
            nuiPost("RemoveAttachment", { AttachmentData: attachment, WeaponData: this.selectedWeapon })
                .then((response) => {
                    this.selectedWeapon = response.data.WeaponData;
                    if (response.data.Attachments) {
                        this.selectedWeaponAttachments = response.data.Attachments;
                    }
                    const nextSlot = this.findNextAvailableSlot(this.playerInventory);
                    if (nextSlot !== null) {
                        response.data.itemInfo.amount = 1;
                        this.playerInventory[nextSlot] = response.data.itemInfo;
                    }
                })
                .catch((error) => {
                    console.error(error);
                    this.selectedWeaponAttachments.splice(index, 0, attachment);
                });
        },
        generateTooltipContent(item) {
            if (!item) {
                return "";
            }
            const description = item.info && item.info.description ? item.info.description.replace(/\n/g, "<br>") : item.description ? item.description.replace(/\n/g, "<br>") : "No description available.";
            let content = `<div class="tip__head"><div class="tip__art"><img src="images/${item.image}" alt="" /></div>`;
            content += `<div class="tip__text"><div class="tip__title">${item.label}</div><div class="tip__desc">${description}</div></div></div>`;
            content += `<dl class="tip__rows">`;
            if (item.info && Object.keys(item.info).length > 0 && item.info.display !== false) {
                for (const [key, value] of Object.entries(item.info)) {
                    if (key !== "description" && key !== "display") {
                        let valueStr = value;
                        if (key === "attachments") {
                            valueStr = Object.keys(value).length > 0 ? "true" : "false";
                        }
                        content += `<dt>${this.formatKey(key)}</dt><dd>${valueStr}</dd>`;
                    }
                }
            }
            if (item.amount !== undefined) {
                content += `<dt>Amount</dt><dd class="v-num">${item.amount}</dd>`;
            }
            content += `<dt>Weight</dt><dd class="v-num">${item.weight !== undefined && item.weight !== null ? (item.weight / 1000).toFixed(1) : "N/A"} kg</dd>`;
            if (this.isShopInventory && this.tooltip.inventory === "other" && item.price !== undefined) {
                content += `<dt>Price</dt><dd class="v-num tip__price">$${item.price}</dd>`;
            }
            content += `</dl>`;
            return content;
        },
        // ── Presentation helpers (no protocol involved) ──
        svg(name) {
            return icon(name);
        },
        hasQuality(item) {
            return !!(item && item.info && typeof item.info === "object" && "quality" in item.info);
        },
        qualityClass(item) {
            const quality = item.info.quality;
            return quality > 75 ? "high" : quality > 25 ? "medium" : "low";
        },
        wearStyle(item) {
            const quality = Math.max(0, Math.min(100, Number(item.info.quality) || 0));
            return { right: `calc(8px + (100% - 16px) * ${(100 - quality) / 100})` };
        },
        selectSlot(slot, inventory) {
            this.selectedSlot = slot;
            this.selectedInventory = slot === null ? null : inventory;
        },
        isSelectedSlot(slot, inventory) {
            return this.selectedSlot === slot && this.selectedInventory === inventory && !!this.getItemInSlot(slot, inventory);
        },
        showTooltip(event, slot, inventory) {
            if (this.currentlyDraggingItem || !this.getItemInSlot(slot, inventory)) {
                this.hideTooltip();
                return;
            }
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
            this.tooltip = { slot, inventory, style };
        },
        hideTooltip() {
            if (this.tooltip.slot !== null) this.tooltip = { slot: null, inventory: "player", style: {} };
        },
        // Middle column buttons: the same actions as the context menu, on the selected player item.
        // The amount field picks how many (empty = the whole stack, like dragging).
        selectedAmount() {
            const amount = Number(this.transferAmount);
            return this.transferAmount === null || this.transferAmount === "" || !(amount > 0) ? "all" : amount;
        },
        useSelected() {
            if (this.selectedPlayerItem) this.useItem(this.selectedPlayerItem);
        },
        giveSelected() {
            if (this.selectedPlayerItem) this.giveItem(this.selectedPlayerItem, this.selectedAmount());
        },
        dropSelected() {
            if (this.selectedPlayerItem) this.dropItem(this.selectedPlayerItem, this.selectedAmount());
        },
        closeWeaponAttachments() {
            this.showWeaponAttachments = false;
            this.selectedWeapon = null;
            this.selectedWeaponAttachments = [];
        },
        formatKey(key) {
            return key.replace(/_/g, " ").charAt(0).toUpperCase() + key.slice(1);
        },
        postInventoryData(fromInventory, toInventory, fromSlot, toSlot, fromAmount, toAmount) {
            let fromInventoryName = fromInventory === "other" ? this.otherInventoryName : fromInventory;
            let toInventoryName = toInventory === "other" ? this.otherInventoryName : toInventory;

            nuiPost("SetInventoryData", {
                    fromInventory: fromInventoryName,
                    toInventory: toInventoryName,
                    fromSlot,
                    toSlot,
                    fromAmount,
                    toAmount,
                })
                .then((response) => {
                    this.clearDragData();
                })
                .catch((error) => {
                    console.error("Error posting inventory data:", error);
                });
        },
    },
    mounted() {
        window.addEventListener("keydown", (event) => {
            const key = event.key;
            if (key === "Escape" || key === "Tab") {
                if (this.isInventoryOpen) {
                    this.closeInventory();
                }
            }
        });

        window.addEventListener("message", (event) => {
            switch (event.data.action) {
                case "open":
                    this.openInventory(event.data);
                    break;
                case "close":
                    this.closeInventory();
                    break;
                case "update":
                    this.updateInventory(event.data);
                    break;
                case "toggleHotbar":
                    this.toggleHotbar(event.data);
                    break;
                case "itemBox":
                    this.showItemNotification(event.data);
                    break;
                case "requiredItem":
                    this.showRequiredItem(event.data);
                    break;
                default:
                    console.warn(`Unexpected action: ${event.data.action}`);
            }
        });
    },
    beforeUnmount() {
        window.removeEventListener("mousemove", () => {});
        window.removeEventListener("keydown", () => {});
        window.removeEventListener("message", () => {});
    },
});

InventoryContainer.mount("#app");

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
    console.info(`[preview] NUI callback ${callback}`, body);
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
            boxes.forEach(([type, name, label, amount], i) =>
                setTimeout(() => send({ action: "itemBox", type, amount, item: { name, label, image: `${name}.png` } }), i * 3200)
            );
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
