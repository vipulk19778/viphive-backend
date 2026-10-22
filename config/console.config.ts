const configureConsole = () => {
  if (process.env.NODE_ENV === "production") {
    console.log = () => {};
  }
};

export default configureConsole;
