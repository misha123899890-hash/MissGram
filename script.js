
let sidebarHeader = document.querySelector(".sidebar-header"),
inputSearch = document.querySelector(".search-btn"),faArrowLeft = document.querySelector(".fa-arrow-left"),files = document.querySelector(".files"),chatpanelContainer = document.querySelector(".container"),chatList1 = document.querySelector("#chat-list-id"),faArrowLeftBack = document.querySelector("#backBtn")

inputSearch.addEventListener("focus", () => {
  sidebarHeader.classList.add('focus');
  files.classList.add('active');
  
});
faArrowLeft.addEventListener("click", () =>{
  sidebarHeader.classList.remove('focus');
  files.classList.remove('active')
})
chatList1.addEventListener('click', () =>{
  chatpanelContainer.classList.add('active');
 
  
});
faArrowLeftBack.addEventListener("click", () => {
  chatpanelContainer.classList.remove('active');
})
