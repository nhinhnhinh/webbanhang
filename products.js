const productCatalog = [
  {
    id: "ao-thu-hoa-cam",
    name: "ÁO DÀI THƯ HOẠ",
    category: "Áo dài",
    price: 4850000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DDCAMPAIGNTET3191.jpg?v=1796280880&width=1100"],
    color: "Cam",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-to-mien-trang",
    name: "ÁO DÀI TỐ MIÊN",
    category: "Áo dài",
    price: 4850000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DDCAMPAIGNTET3080.jpg?v=1796119188&width=1100"],
    color: "Trắng",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-to-anh-den",
    name: "ÁO DÀI TƠ ẢNH",
    category: "Áo dài",
    price: 4850000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/4_171245f6-321a-4e30-b85a-ad0716fa6fb6.jpg?v=1796118269&width=1100"],
    color: "Đen",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-moc-mien-hong-nhat",
    name: "ÁO DÀI MỘC MIÊN",
    category: "Áo dài",
    price: 1690000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANG281026141295copy.jpg?v=1794312065&width=1100"],
    color: "Hồng nhạt",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-moc-mien-tim",
    name: "ÁO DÀI MỘC MIÊN",
    category: "Áo dài",
    price: 1690000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANG281026141621copy.jpg?v=1794312294&width=1100"],
    color: "Tím",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-moc-mien-xanh-co-vit",
    name: "ÁO DÀI MỘC MIÊN",
    category: "Áo dài",
    price: 1690000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANG_281026143307_copy.jpg?v=1794311962&width=1100"],
    color: "Xanh cổ vịt",
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-tien-sa",
    name: "ÁO DÀI TIÊN SA",
    category: "Áo dài",
    price: 2950000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107266017copy3.jpg?v=1787219315&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-thu-hien-vay-hai-day-dam-tien-1",
    name: "ÁO DÀI THƯ HIÊN - VÁY HAI DÂY DẶM TIÊN",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265918copy4.jpg?v=1787218844&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "quan-van-nga-5",
    name: "QUẦN VÂN NGA",
    category: "Phối áo dài",
    price: 1350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265779copy3.jpg?v=1787217874&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-la-yen-ao-dai-thu-hien-vay-hai-day-dam-tien",
    name: "ÁO DÀI LA YÊN - ÁO DÀI THƯ HIÊN - VÁY HAI DÂY DẶM TIÊN",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265820copy3.jpg?v=1787217874&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-thu-hien-vay-hai-day-dam-tien",
    name: "ÁO DÀI THƯ HIÊN - VÁY HAI DÂY DẶM TIÊN",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265701copy4.jpg?v=1787216608&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-la-yen-ao-dai-khau-manh-ao-thuong-am",
    name: "ÁO DÀI LA YÊN - ÁO DÀI KHÂU MANH - ÁO THƯƠNG ÂM",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265652copy4.jpg?v=1787216092&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-khau-manh-ao-thuong-am",
    name: "ÁO DÀI KHÂU MANH - ÁO THƯƠNG ÂM",
    category: "Áo dài",
    price: 2950000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265537copy4.jpg?v=1787215547&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "quan-van-nga-2",
    name: "QUẦN VÂN NGA",
    category: "Phối áo dài",
    price: 1750000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265289copy5.jpg?v=1787214349&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "yem-van-vu-1",
    name: "YẾM VÂN VŨ",
    category: "Phối áo dài",
    price: 1090000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265344copy5.jpg?v=1787214349&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-thu-hien-ao-thuong-am-1",
    name: "ÁO DÀI THƯ HIÊN - ÁO THƯƠNG ÂM",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265344copy5.jpg?v=1787214349&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "quan-van-nga-1",
    name: "QUẦN VÂN NGA",
    category: "Phối áo dài",
    price: 1750000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265217copy3.jpg?v=1787214025&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-thu-hien-ao-thuong-am",
    name: "ÁO DÀI THƯ HIÊN - ÁO THƯƠNG ÂM",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265198copy3.jpg?v=1787214025&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-la-yen-ao-dai-tien-sa",
    name: "ÁO DÀI LA YÊN - ÁO DÀI TIÊN SA",
    category: "Áo dài",
    price: 2350000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107265068copy3.jpg?v=1787213270&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "tien-sa",
    name: "ÁO DÀI TIÊN SA",
    category: "Áo dài",
    price: 2950000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/DINGDANGAODAI0107264882copy3.jpg?v=1787136749&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-copy-6",
    name: "ÁO DÀI HOA HƯƠNG - ÁO DÀI HỘI CÁT",
    category: "Áo dài",
    price: 2450000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/0144.jpg?v=1767843482&width=1100"],
    sizes: ["XS", "S", "M", "L"]
  },
  {
    id: "ao-dai-copy-5",
    name: "ÁO DÀI DIỆU MÂY - ÁO DÀI MÃN ĐƯỜNG",
    category: "Áo dài",
    price: 3500000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/092_70290991-cc0e-4e8f-9487-5c27e2c55e22.jpg?v=1767842006&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-copy-copy",
    name: "ÁO DÀI Ý ĐÀO - ÁO DÀI HỘI CÁT",
    category: "Áo dài",
    price: 5500000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/0133.jpg?v=1767859673&width=1100"],
    sizes: ["S", "M", "L"]
  },
  {
    id: "ao-dai-copy-4",
    name: "ÁO DÀI NÉT LIỄU - ÁO DÀI MÃN ĐƯỜNG",
    category: "Áo dài",
    price: 5500000,
    images: ["https://dingdangvietnam.com/cdn/shop/files/087_1fd57989-3f27-43ef-97b9-4fc67c855f3d.jpg?v=1767841805&width=1100"],
    sizes: ["S", "M", "L"]
  }
];

if (typeof window !== "undefined") window.PRODUCTS = productCatalog;
if (typeof module !== "undefined" && module.exports) module.exports = productCatalog;
