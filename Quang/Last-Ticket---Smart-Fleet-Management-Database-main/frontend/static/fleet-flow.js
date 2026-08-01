// Dữ liệu danh sách Tài xế ban đầu
let driversData = [
  {
    code: "DRV001",
    name: "Nguyen Van An",
    phone: "0912 448 201",
    emergency: "0912 448 202",
    depot: "Ha Noi Central",
    license: "Class C, exp 2026-07-28",
    status: "Active",
    score: 92,
    incidents: 0,
    blocked: false,
    certifications: [
      { name: "Hazmat handling", status: "Valid" },
      { name: "Heavy vehicle class D", status: "Valid" }
    ],
    assignment: { vehicle: "29H-812.44", route: "Ha Noi — Bac Ninh", status: "In progress" }
  },
  {
    code: "DRV004",
    name: "Tran Van B",
    phone: "0918 123 456",
    emergency: "0918 123 457",
    depot: "Ha Noi Central",
    license: "Class C, exp 2027-05-10",
    status: "Active",
    score: 85,
    incidents: 0,
    blocked: false,
    certifications: [
      { name: "Hazmat handling", status: "Valid" }
    ],
    assignment: null
  },
  {
    code: "DRV012",
    name: "Pham Duc Thang",
    phone: "0975 208 744",
    emergency: "0975 208 745",
    depot: "Ha Noi Central",
    license: "Class C, exp 2028-01-09",
    status: "Active",
    score: 47,
    incidents: 2,
    blocked: true,
    certifications: [
      { name: "Hazmat handling", status: "Valid" },
      { name: "Heavy vehicle class D", status: "Expires in 12 days" }
    ],
    assignment: { vehicle: "30F-105.67", route: "Ha Noi — Hai Phong", status: "In progress" }
  }
];

// 1. RENDER BẢNG DRIVERS LIST
function renderDriversTable() {
  const tbody = document.getElementById("drivers-tbody");
  if (!tbody) return;
  tbody.innerHTML = "";

  driversData.forEach(driver => {
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    
    // Bấm vào bất kỳ đâu trên dòng hoặc Tên sẽ mở Driver Detail Modal
    tr.onclick = () => openDriverDetailModal(driver.code);

    const isDanger = driver.score <= 50 || driver.blocked;

    tr.innerHTML = `
      <td><strong>${driver.code}</strong></td>
      <td><span class="driver-name-link" style="color: #1e3a8a; font-weight: 600;">${driver.name}</span></td>
      <td><span class="status-tag ${driver.blocked ? 'tag-warning' : 'tag-active'}">${driver.status}</span></td>
      <td><strong style="color: ${isDanger ? '#b91c1c' : 'inherit'}">${driver.score}</strong></td>
    `;
    tbody.appendChild(tr);
  });

  // Cập nhật thống kê
  const blockedCount = driversData.filter(d => d.score <= 50 || d.blocked).length;
  document.getElementById("drivers-summary").innerText = `${driversData.length} drivers · ${blockedCount} blocked`;
}

// 2. BƯỚC 2: MỞ / ĐÓNG MODAL ADD DRIVER
function openAddDriverModal() {
  document.getElementById("modal-add-driver").classList.remove("hidden");
}

function closeAddDriverModal() {
  document.getElementById("modal-add-driver").classList.add("hidden");
  document.getElementById("form-add-driver").reset();
}

// KHI BẤM "SAVE DRIVER": THÊM VÀO DANH SÁCH & HIỆN LẠI TRANG DRIVERS LIST
function handleSaveDriver(event) {
  event.preventDefault();

  const newDriver = {
    code: document.getElementById("input-code").value,
    name: document.getElementById("input-name").value,
    phone: document.getElementById("input-phone").value,
    emergency: document.getElementById("input-emergency").value || "N/A",
    depot: document.getElementById("select-depot").value,
    license: `${document.getElementById("select-license").value}, exp ${document.getElementById("input-expiry").value || '2026-12-31'}`,
    status: "Active",
    score: 100, // Tài xế mới tạo mặc định score 100
    incidents: 0,
    blocked: false,
    certifications: [{ name: "Standard Driving License", status: "Valid" }],
    assignment: null
  };

  driversData.unshift(newDriver); // Thêm vào đầu danh sách
  closeAddDriverModal();          // Đóng Modal Add Driver
  renderDriversTable();           // Hiện lại Trang Drivers List đã cập nhật
}

// 3. BƯỚC 3: MỞ / ĐÓNG MODAL DRIVER DETAIL (Khi bấm vào tên bất kỳ)
function openDriverDetailModal(code) {
  const driver = driversData.find(d => d.code === code);
  if (!driver) return;

  // Lấy 2 chữ cái đầu làm Avatar Circle
  const initials = driver.name.split(" ").map(n => n[0]).slice(-2).join("");
  document.getElementById("detail-avatar").innerText = initials;

  document.getElementById("detail-name").innerText = driver.name;
  document.getElementById("detail-sub-code").innerText = `${driver.code} · ${driver.depot}`;
  
  const scoreEl = document.getElementById("detail-score");
  scoreEl.innerText = driver.score;
  scoreEl.className = driver.score <= 50 ? "score-number danger" : "score-number";

  document.getElementById("detail-incidents").innerText = driver.incidents;
  document.getElementById("detail-phone").innerText = driver.phone;
  document.getElementById("detail-emergency").innerText = driver.emergency;
  document.getElementById("detail-license").innerText = driver.license;
  document.getElementById("detail-employment").innerText = driver.status;

  // Cảnh báo Blocked Banner
  const banner = document.getElementById("detail-blocked-banner");
  if (driver.blocked || driver.score <= 50) {
    document.getElementById("detail-blocked-reason").innerText = `Safety score ${driver.score}. Cannot be assigned until training is complete.`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }

  // Certifications
  const certContainer = document.getElementById("detail-certifications-list");
  certContainer.innerHTML = driver.certifications.map(c => `
    <div class="data-row">
      <span>${c.name}</span>
      <span class="status-tag ${c.status.includes('Expires') ? 'tag-warning' : 'tag-valid'}">${c.status}</span>
    </div>
  `).join("");

  // Current Assignment
  const assignContainer = document.getElementById("detail-assignment-info");
  if (driver.assignment) {
    assignContainer.innerHTML = `
      <div class="data-row"><span class="data-label">Vehicle</span><span><strong>${driver.assignment.vehicle}</strong></span></div>
      <div class="data-row"><span class="data-label">Route</span><span>${driver.assignment.route}</span></div>
      <div class="data-row"><span class="data-label">Status</span><span>${driver.assignment.status}</span></div>
    `;
  } else {
    assignContainer.innerHTML = `<div class="data-row"><span class="data-label">Status</span><span>No active assignment</span></div>`;
  }

  // Hiển thị Modal Driver Detail
  document.getElementById("modal-driver-detail").classList.remove("hidden");
}

function closeDriverDetailModal() {
  document.getElementById("modal-driver-detail").classList.add("hidden");
}

// Khởi chạy mặc định khi load trang
document.addEventListener("DOMContentLoaded", renderDriversTable);